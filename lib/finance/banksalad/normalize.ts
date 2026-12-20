import { createHash } from "node:crypto";

import {
  ParsedTransaction,
  SourceType,
  TransactionType,
} from "../types";

import { BanksaladRawTransaction } from "./parser";

/*
 * =========================================================
 * 뱅크샐러드 거래 → 시스템 표준 거래
 *
 * 회계 불변조건 (AGENTS.md)
 *   - 카드대금 결제는 추가 비용이 아니다 → CARD_SETTLEMENT
 *   - 내 계좌 간 이체는 손익 제외 → INTERNAL_TRANSFER
 *   - 투자 이체는 자본 배분 → INVESTMENT_TRANSFER
 *   - 대출 원리금은 생활비와 분리 → DEBT_PAYMENT
 *   - 환불·더치페이·법카정산은 비용 차감 → REFUND / REIMBURSEMENT
 * =========================================================
 */

export type BanksaladTransaction = ParsedTransaction & {
  sourceSystem: "BANKSALAD";
  paymentMethod: string;
  transactionTime: string | null;
  currency: string;
};

/*
 * 결제수단 이름으로 자금 원천 구분.
 * 간편결제를 먼저 본다 ("카카오페이 간편결제" 등).
 */
export function sourceTypeFromPaymentMethod(paymentMethod: string): SourceType {
  const name = paymentMethod.toLowerCase();

  if (/페이|pay|간편결제|머니/.test(name)) {
    return "PAY";
  }
  if (/카드|체크/.test(name)) {
    return "CARD";
  }
  if (!name) {
    return "OTHER";
  }
  return "BANK";
}

type MappedType = {
  transactionType: TransactionType;
  categoryL1: string | null;
  categoryL2: string | null;
  reviewRequired: boolean;
};

export function mapBanksaladType(raw: BanksaladRawTransaction): MappedType {
  const { type, categoryL1, categoryL2, amount } = raw;

  const result = (
    transactionType: TransactionType,
    reviewRequired = false
  ): MappedType => ({
    transactionType,
    categoryL1,
    categoryL2,
    reviewRequired,
  });

  if (type === "지출") {
    // 지출 타입의 양수 금액은 승인취소·환불
    if (amount > 0) {
      return result("REFUND");
    }
    if (categoryL1 === "금융" && categoryL2 === "이자/대출") {
      return result("DEBT_PAYMENT");
    }
    return result("EXPENSE", !categoryL1);
  }

  if (type === "수입") {
    if (categoryL1 === "더치페이") {
      return result("REIMBURSEMENT");
    }
    return result("INCOME", !categoryL1);
  }

  if (type === "이체") {
    switch (categoryL1) {
      case "카드대금":
        return result("CARD_SETTLEMENT");
      case "내계좌이체":
        return categoryL2 === "법카정산"
          ? result("REIMBURSEMENT")
          : result("INTERNAL_TRANSFER");
      case "저축":
      case "현금":
        return result("INTERNAL_TRANSFER");
      case "투자":
        return result("INVESTMENT_TRANSFER");
      default:
        // "이체 > 이체", "이체 > 미분류": 상대방·목적을 사람이 확인해야 한다
        return result("REVIEW_REQUIRED", true);
    }
  }

  return result("OTHER", true);
}

export function toBanksaladTransaction(
  raw: BanksaladRawTransaction
): BanksaladTransaction {
  const mapped = mapBanksaladType(raw);

  return {
    transactionDate: raw.date,
    sourceType: sourceTypeFromPaymentMethod(raw.paymentMethod),
    accountName: raw.paymentMethod || null,
    counterparty: raw.content || null,
    description: raw.memo ?? raw.content ?? null,

    transactionType: mapped.transactionType,
    categoryL1: mapped.categoryL1,
    categoryL2: mapped.categoryL2,
    fixedVariable: null,
    essentialOptional: null,

    amount: raw.amount,
    grossAmount: null,
    benefitAmount: null,
    feeAmount: null,
    netAmount: null,
    originalAmount: null,
    originalCurrency: raw.currency === "KRW" ? null : raw.currency,
    exchangeRate: null,

    reviewRequired: mapped.reviewRequired,
    sourceRow: raw.rowNumber,

    rawData: {
      source: "BANKSALAD",
      날짜: raw.date,
      시간: raw.time,
      타입: raw.type,
      대분류: raw.categoryL1 ?? "미분류",
      소분류: raw.categoryL2 ?? "미분류",
      내용: raw.content,
      금액: raw.amount,
      화폐: raw.currency,
      결제수단: raw.paymentMethod,
      메모: raw.memo,
    },

    sourceSystem: "BANKSALAD",
    paymentMethod: raw.paymentMethod,
    transactionTime: raw.time,
    currency: raw.currency,
  };
}

function normalizeIdentityText(value: string | null) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/*
 * 뱅크샐러드 거래 고유키.
 *
 * 내보내기마다 최근 1년이 겹쳐 들어오므로,
 * 뱅크샐러드 앱에서 바뀔 수 있는 분류값은 빼고
 * 날짜·시각·결제수단·내용·금액으로만 식별한다.
 * 같은 키가 한 파일에 여러 번 나오면 등장 순번을 붙인다
 * (같은 시각 지하철 2회 결제 같은 정상 거래 보존).
 */
export function getBanksaladIdentityBase(raw: BanksaladRawTransaction) {
  return [
    "BANKSALAD",
    raw.date,
    raw.time ?? "",
    normalizeIdentityText(raw.paymentMethod),
    normalizeIdentityText(raw.content),
    raw.amount,
    raw.currency,
  ].join("|");
}

export function buildBanksaladTransactionId(
  raw: BanksaladRawTransaction,
  occurrence: number
) {
  return createHash("sha256")
    .update(`${getBanksaladIdentityBase(raw)}|occurrence:${occurrence}`)
    .digest("hex");
}
