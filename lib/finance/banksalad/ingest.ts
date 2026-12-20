import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  applyClassificationRules,
  StoredClassificationRule,
} from "../classification-rules";

import {
  PnlAccount,
  PnlMappingRule,
  resolvePnlAccountCode,
} from "../pnl/accounts";

import {
  BanksaladSnapshot,
  parseBanksaladWorkbook,
} from "./parser";

import {
  BanksaladTransaction,
  buildBanksaladTransactionId,
  getBanksaladIdentityBase,
  toBanksaladTransaction,
} from "./normalize";

import {
  extractXlsxFromZip,
  isOfficeOpenXml,
  isZipBuffer,
} from "./zip";

/*
 * =========================================================
 * 뱅크샐러드 내보내기 적재
 *
 * zip(암호) 또는 xlsx → 거래 upsert + 재무현황 스냅샷 저장.
 * 업로드 API와 Gmail 자동 수집이 같은 함수를 사용한다.
 * =========================================================
 */

export type BanksaladIngestInput = {
  userId: string;
  buffer: Buffer;
  filename: string;
  password?: string | null;
};

export type BanksaladIngestResult = {
  batchId: string;
  filename: string;
  parsedCount: number;
  skippedZeroCount: number;
  insertedCount: number;
  duplicateCount: number;
  payDoubleEntryCount: number;
  ruleMatchedCount: number;
  reviewRequiredCount: number;
  unmappedPnlCount: number;
  snapshot: {
    asOfDate: string;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    liquidAssets: number;
    creditScore: number | null;
    itemCount: number;
    loanCount: number;
  };
};

export class BanksaladDuplicateFileError extends Error {
  constructor(
    message: string,
    public readonly batch: Record<string, unknown>
  ) {
    super(message);
    this.name = "BanksaladDuplicateFileError";
  }
}

const CHUNK_SIZE = 500;

function sha256(buffer: Buffer | string) {
  return createHash("sha256").update(buffer).digest("hex");
}

/*
 * zip이면 비밀번호로 풀고, xlsx면 그대로 사용한다.
 * 비밀번호를 넘기지 않으면 서버 환경변수 BANKSALAD_ZIP_PASSWORD를 쓴다.
 */
export function unpackBanksaladFile(
  buffer: Buffer,
  filename: string,
  password?: string | null
) {
  // xlsx 자체도 zip 구조이므로 Office 문서인지 먼저 확인
  if (!isZipBuffer(buffer) || isOfficeOpenXml(buffer)) {
    return { xlsx: buffer, innerFilename: filename };
  }

  const { filename: innerFilename, content } = extractXlsxFromZip(
    buffer,
    password || process.env.BANKSALAD_ZIP_PASSWORD || null
  );

  return { xlsx: content, innerFilename };
}

async function prepareBatch(
  supabase: SupabaseClient,
  userId: string,
  filename: string,
  sourceFingerprint: string
) {
  const { data: existing, error } = await supabase
    .from("upload_batches")
    .select("id, original_filename, status, parsed_count, inserted_count, duplicate_count, created_at")
    .eq("user_id", userId)
    .eq("source_fingerprint", sourceFingerprint)
    .maybeSingle();

  if (error) {
    throw new Error(`업로드 이력 조회 실패: ${error.message}`);
  }

  if (existing?.status === "COMPLETED") {
    throw new BanksaladDuplicateFileError("이미 정상 처리된 파일입니다.", existing);
  }
  if (existing?.status === "PROCESSING") {
    throw new BanksaladDuplicateFileError("현재 처리 중인 파일입니다.", existing);
  }

  if (existing?.status === "FAILED") {
    // 실패한 시도에서 일부 저장된 데이터 정리 후 재시도
    const { error: cleanupError } = await supabase
      .from("transactions")
      .delete()
      .eq("user_id", userId)
      .eq("upload_batch_id", existing.id);

    if (cleanupError) {
      throw new Error(`실패 Batch 초기화 실패: ${cleanupError.message}`);
    }

    const { data: retried, error: retryError } = await supabase
      .from("upload_batches")
      .update({
        original_filename: filename,
        source_type: "BANKSALAD",
        status: "PROCESSING",
        parsed_count: 0,
        inserted_count: 0,
        duplicate_count: 0,
        error_message: null,
        completed_at: null,
      })
      .eq("id", existing.id)
      .eq("user_id", userId)
      .select("id")
      .single();

    if (retryError || !retried) {
      throw new Error(retryError?.message ?? "실패한 업로드를 재시작하지 못했습니다.");
    }
    return retried.id as string;
  }

  const { data: created, error: createError } = await supabase
    .from("upload_batches")
    .insert({
      user_id: userId,
      source_type: "BANKSALAD",
      original_filename: filename,
      source_fingerprint: sourceFingerprint,
      status: "PROCESSING",
    })
    .select("id")
    .single();

  if (createError || !created) {
    throw new Error(createError?.message ?? "업로드 Batch 생성에 실패했습니다.");
  }
  return created.id as string;
}

async function loadRules(supabase: SupabaseClient, userId: string) {
  const [classification, pnlRules, pnlAccounts] = await Promise.all([
    supabase
      .from("classification_rules")
      .select(
        "id, source_type, match_field, match_operator, match_value, match_value_normalized, amount_direction, transaction_type, category_l1, category_l2, fixed_variable, essential_optional, priority, is_active"
      )
      .eq("user_id", userId)
      .eq("is_active", true)
      // 우리은행/우리카드 원본 전용 규칙(옛 분류 체계)은 적용하지 않는다
      .or("source_system.is.null,source_system.eq.BANKSALAD"),
    supabase
      .from("pnl_mapping_rules")
      .select("id, user_id, transaction_type, category_l1, category_l2, account_code, priority, is_active")
      .or(`user_id.is.null,user_id.eq.${userId}`)
      .eq("is_active", true),
    supabase
      .from("pnl_accounts")
      .select("code, name_ko, section, cost_behavior, is_contra, sort_order")
      .eq("is_active", true),
  ]);

  for (const response of [classification, pnlRules, pnlAccounts]) {
    if (response.error) {
      throw new Error(`분류 규칙 조회 실패: ${response.error.message}`);
    }
  }

  return {
    classificationRules: (classification.data ?? []) as StoredClassificationRule[],
    pnlRules: (pnlRules.data ?? []) as PnlMappingRule[],
    pnlAccounts: new Map(
      ((pnlAccounts.data ?? []) as PnlAccount[]).map((account) => [account.code, account])
    ),
  };
}

async function saveSnapshot(
  supabase: SupabaseClient,
  userId: string,
  batchId: string,
  snapshot: BanksaladSnapshot
) {
  // 같은 기준일 스냅샷은 최신 업로드로 교체 (하위 항목은 cascade 삭제)
  const { error: deleteError } = await supabase
    .from("asset_snapshots")
    .delete()
    .eq("user_id", userId)
    .eq("as_of_date", snapshot.asOfDate);

  if (deleteError) {
    throw new Error(`기존 스냅샷 정리 실패: ${deleteError.message}`);
  }

  const { data: created, error } = await supabase
    .from("asset_snapshots")
    .insert({
      user_id: userId,
      upload_batch_id: batchId,
      as_of_date: snapshot.asOfDate,
      period_start: snapshot.periodStart,
      period_end: snapshot.periodEnd,
      credit_score: snapshot.creditScore,
      credit_bureau: snapshot.creditBureau,
      total_assets: snapshot.totalAssets,
      total_liabilities: snapshot.totalLiabilities,
      liquid_assets: snapshot.liquidAssets,
      raw_summary: { cashflow: snapshot.cashflow },
    })
    .select("id")
    .single();

  if (error || !created) {
    throw new Error(`스냅샷 저장 실패: ${error?.message ?? "unknown"}`);
  }

  const snapshotId = created.id as string;

  const children: [string, Record<string, unknown>[]][] = [
    [
      "asset_snapshot_items",
      snapshot.items.map((item) => ({
        snapshot_id: snapshotId,
        user_id: userId,
        side: item.side,
        asset_class: item.assetClass,
        product_name: item.productName,
        amount: item.amount,
        is_liquid: item.isLiquid,
        sort_order: item.sortOrder,
      })),
    ],
    [
      "loan_snapshots",
      snapshot.loans.map((loan) => ({
        snapshot_id: snapshotId,
        user_id: userId,
        loan_type: loan.loanType,
        lender: loan.lender,
        product_name: loan.productName,
        principal: loan.principal,
        balance: loan.balance,
        interest_rate: loan.interestRate,
        opened_on: loan.openedOn,
        matures_on: loan.maturesOn,
      })),
    ],
    [
      "insurance_snapshots",
      snapshot.insurances.map((insurance) => ({
        snapshot_id: snapshotId,
        user_id: userId,
        insurer: insurance.insurer,
        product_name: insurance.productName,
        contract_status: insurance.contractStatus,
        total_paid: insurance.totalPaid,
        contract_date: insurance.contractDate,
        maturity_date: insurance.maturityDate,
      })),
    ],
    [
      "investment_snapshots",
      snapshot.investments.map((investment) => ({
        snapshot_id: snapshotId,
        user_id: userId,
        product_type: investment.productType,
        institution: investment.institution,
        product_name: investment.productName,
        principal: investment.principal,
        valuation: investment.valuation,
        return_rate: investment.returnRate,
        opened_on: investment.openedOn,
        matures_on: investment.maturesOn,
      })),
    ],
  ];

  for (const [table, rows] of children) {
    if (rows.length === 0) {
      continue;
    }
    const { error: childError } = await supabase.from(table).insert(rows);
    if (childError) {
      throw new Error(`${table} 저장 실패: ${childError.message}`);
    }
  }
}

export async function ingestBanksaladFile(
  supabase: SupabaseClient,
  input: BanksaladIngestInput
): Promise<BanksaladIngestResult> {
  const { userId, buffer, filename } = input;

  // 1. zip 해제 (실패 시 Batch를 만들지 않고 바로 오류)
  const { xlsx, innerFilename } = unpackBanksaladFile(buffer, filename, input.password);

  // zip과 그 안의 xlsx를 같은 파일로 취급하도록 xlsx 내용으로 fingerprint
  const sourceFingerprint = sha256(`BANKSALAD:${sha256(xlsx)}`);
  const batchId = await prepareBatch(supabase, userId, filename, sourceFingerprint);

  try {
    // 2. 파싱 (기간은 zip 파일명 또는 내부 xlsx 파일명에서)
    const workbook = parseBanksaladWorkbook(xlsx, {
      filename: /\d{4}-\d{2}-\d{2}\s*~/.test(filename) ? filename : innerFilename,
    });

    if (workbook.transactions.length === 0) {
      throw new Error("가계부 내역에서 거래를 찾지 못했습니다.");
    }

    const rules = await loadRules(supabase, userId);

    // 3. 정규화 + 사용자 FUTURE 규칙 + P&L 계정
    let ruleMatchedCount = 0;
    let skippedZeroCount = 0;
    const occurrence = new Map<string, number>();
    const payload: Record<string, unknown>[] = [];

    for (const raw of workbook.transactions) {
      // 금액 0원 행(이자 계산 기간 표시 등)은 원장에 넣지 않는다
      if (raw.amount === 0) {
        skippedZeroCount += 1;
        continue;
      }

      const identity = getBanksaladIdentityBase(raw);
      const nth = (occurrence.get(identity) ?? 0) + 1;
      occurrence.set(identity, nth);

      const base = toBanksaladTransaction(raw);

      // 비용회수(더치페이·법카정산)는 거래처 규칙이 덮어쓰지 못하게 보호한다.
      // 회사는 급여와 법카정산을 같은 이름으로 보내므로 '회사명 → 급여' 규칙이
      // 정산금을 매출로 바꾸는 것을 막는다. (환불 보호와 같은 원칙)
      const applied =
        base.transactionType === "REIMBURSEMENT"
          ? { transaction: base, matchedRule: null }
          : applyClassificationRules(base, rules.classificationRules);
      if (applied.matchedRule) {
        ruleMatchedCount += 1;
      }
      const transaction = applied.transaction as BanksaladTransaction;

      const pnlAccountCode = resolvePnlAccountCode(rules.pnlRules, transaction);
      const account = rules.pnlAccounts.get(pnlAccountCode);

      payload.push({
        user_id: userId,
        upload_batch_id: batchId,
        transaction_id: buildBanksaladTransactionId(raw, nth),
        transaction_date: transaction.transactionDate,
        transaction_time: base.transactionTime,
        source_type: transaction.sourceType,
        source_system: "BANKSALAD",
        payment_method: base.paymentMethod,
        account_name: transaction.accountName,
        counterparty: transaction.counterparty,
        description: transaction.description,
        transaction_type: transaction.transactionType,
        category_l1: transaction.categoryL1,
        category_l2: transaction.categoryL2,
        fixed_variable: transaction.fixedVariable ?? account?.cost_behavior ?? null,
        essential_optional: transaction.essentialOptional,
        amount: transaction.amount,
        gross_amount: transaction.grossAmount,
        benefit_amount: transaction.benefitAmount,
        fee_amount: transaction.feeAmount,
        net_amount: transaction.netAmount,
        original_amount: transaction.originalAmount,
        original_currency: transaction.originalCurrency,
        exchange_rate: transaction.exchangeRate,
        include_in_ledger: true,
        review_required: transaction.reviewRequired,
        source_row: transaction.sourceRow,
        raw_data: transaction.rawData,
        pnl_account_code: pnlAccountCode,
      });
    }

    // 4. 거래 저장 (이미 있는 거래는 건드리지 않음: 사용자 수정 보존)
    let insertedCount = 0;
    for (let start = 0; start < payload.length; start += CHUNK_SIZE) {
      const { data, error } = await supabase
        .from("transactions")
        .upsert(payload.slice(start, start + CHUNK_SIZE), {
          onConflict: "user_id,transaction_id",
          ignoreDuplicates: true,
        })
        .select("id");

      if (error) {
        throw new Error(error.message);
      }
      insertedCount += data?.length ?? 0;
    }

    // 5. 간편결제/머니 이중기록 정리 (같은 결제가 두 번 기록된 건을 DUPLICATE 처리)
    const { data: payDoubleCount, error: payDoubleError } = await supabase.rpc(
      "mark_banksalad_pay_double_entries",
      { p_user_id: userId }
    );
    if (payDoubleError) {
      throw new Error(payDoubleError.message);
    }

    // 5-1. 적금·청약 계좌 입금 = 저축, 같은 날 주계좌 출금은 내 계좌 간 이체
    const { error: savingsError } = await supabase.rpc("mark_savings_deposits", { p_user_id: userId });
    if (savingsError) {
      throw new Error(savingsError.message);
    }

    // 6. 재무현황 스냅샷
    await saveSnapshot(supabase, userId, batchId, workbook.snapshot);

    // 7. Batch 완료
    const parsedCount = payload.length;
    const duplicateCount = parsedCount - insertedCount;

    const { error: completeError } = await supabase
      .from("upload_batches")
      .update({
        status: "COMPLETED",
        parsed_count: parsedCount,
        inserted_count: insertedCount,
        duplicate_count: duplicateCount,
        error_message: null,
        completed_at: new Date().toISOString(),
      })
      .eq("id", batchId);

    if (completeError) {
      throw new Error(completeError.message);
    }

    const { snapshot } = workbook;

    return {
      batchId,
      filename,
      parsedCount,
      skippedZeroCount,
      insertedCount,
      duplicateCount,
      payDoubleEntryCount: Number(payDoubleCount ?? 0),
      ruleMatchedCount,
      reviewRequiredCount: payload.filter((row) => row.review_required).length,
      unmappedPnlCount: payload.filter(
        (row) => row.pnl_account_code === "EXC_UNCLASSIFIED"
      ).length,
      snapshot: {
        asOfDate: snapshot.asOfDate,
        totalAssets: snapshot.totalAssets,
        totalLiabilities: snapshot.totalLiabilities,
        netWorth: snapshot.totalAssets - snapshot.totalLiabilities,
        liquidAssets: snapshot.liquidAssets,
        creditScore: snapshot.creditScore,
        itemCount: snapshot.items.length,
        loanCount: snapshot.loans.length,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "파일 처리 중 오류가 발생했습니다.";

    await supabase
      .from("upload_batches")
      .update({
        status: "FAILED",
        error_message: message,
        completed_at: new Date().toISOString(),
      })
      .eq("id", batchId);

    throw error;
  }
}
