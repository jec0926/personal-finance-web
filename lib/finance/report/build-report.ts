import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { brokerLabel, loadBrokerPositions } from "../invest/holdings";
import { ANNUALIZED_ACCOUNTS } from "../plan/cost-breakdown";
import { type KpiCode, type KpiTarget, mergeTargets } from "../plan/simulate";

/*
 * =========================================================
 * 자산·P&L 리포트
 *
 * - 자산: 가장 최근 뱅크샐러드 재무현황 스냅샷
 * - P&L: v_monthly_pnl_live (관리회계 계정 기준)
 * - KPI 기준 기간: 이번 달을 제외한 최근 3개월(마감된 달)
 * - 조치 제안: 정해진 규칙으로 계산 (같은 데이터 → 같은 결과)
 * =========================================================
 */

const KPI_WINDOW_MONTHS = 3;
const TREND_MONTHS = 12;
const LOW_DEBT_RATE = 3;
const HIGH_DEBT_RATE = 5;

export type PnlMonth = {
  month: string; // YYYY-MM
  revenue: number;
  opexFixed: number; // 양수 = 비용
  opexVariable: number;
  opexRecovery: number; // 양수 = 비용 감소
  opexNet: number;
  operatingIncome: number;
  nonOpIncome: number;
  nonOpExpense: number;
  netIncome: number;
  unclassifiedAmount: number;
  debtService: number; // 대출 원리금 상환 (배분, 손익 아님)
  saved: number; // 적금·청약 계좌에 실제로 넣은 금액
  reviewCount: number; // 이 달의 검토 필요 거래 수
  /*
   * OPEN: 진행 중인 달
   * PROVISIONAL: 검토 필요 거래가 남아 있어 숫자가 바뀔 수 있음
   * FINAL: 검토가 끝나 숫자가 확정됨
   */
  status: "OPEN" | "PROVISIONAL" | "FINAL";
};

export type AssetBuckets = {
  liquid: number;
  savings: number;
  invest: number;
  movable: number;
  other: number;
};

export type AssetGroup = {
  label: string;
  amount: number;
  items: { name: string; amount: number }[];
};

export type LoanRow = {
  lender: string | null;
  productName: string;
  balance: number;
  interestRate: number | null;
  maturesOn: string | null;
};

export type InvestmentRow = {
  institution: string | null;
  productName: string;
  principal: number;
  valuation: number;
  returnRate: number | null;
};

export type Recommendation = {
  id: string;
  tone: "warning" | "info" | "success";
  title: string;
  detail: string;
  basis: string;
};

export type FinanceReport = {
  generatedAt: string;
  currentMonth: string;
  targets: KpiTarget[];
  assetBuckets: AssetBuckets;
  snapshot: {
    asOfDate: string;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    liquidAssets: number;
    financialNetWorth: number; // 동산(차량 등) 제외 순자산
    creditScore: number | null;
    creditBureau: string | null;
  } | null;
  assetGroups: AssetGroup[];
  loans: LoanRow[];
  loanSummary: { totalBalance: number; weightedRate: number | null; monthlyInterest: number };
  investments: InvestmentRow[];
  investmentSummary: { principal: number; valuation: number; returnRate: number | null };
  pnl: PnlMonth[];
  kpiWindow: string[];
  kpi: {
    avgRevenue: number;
    avgOpexNet: number;
    avgNetIncome: number;
    avgOpexFixed: number;
    avgOpexVariable: number;
    avgDebtService: number;
    /* 기준 기간에 검토 필요 거래가 남아 있으면 PROVISIONAL */
    status: "PROVISIONAL" | "FINAL";
    windowReviewCount: number;
    savingsRate: number | null;
    fixedCostRatio: number | null;
    monthlySaving: number;
    variableCostRatio: number | null;
    emergencyFundMonths: number | null;
    debtToAsset: number | null;
  };
  dataQuality: { reviewRequired: number; unclassifiedAmount: number; corpCardOutstanding: number };
  recommendations: Recommendation[];
};

type PnlViewRow = {
  year_month: string;
  account_code: string;
  section: string | null;
  cost_behavior: string | null;
  is_contra: boolean | null;
  signed_amount: number | string;
};

function monthKey(date: string) {
  return date.slice(0, 7);
}

function addMonths(month: string, delta: number) {
  const [year, mon] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function currentMonthKst() {
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function average(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function buildPnl(
  rows: PnlViewRow[],
  months: string[],
  reviewByMonth: Map<string, number>,
  currentMonth: string,
  savedByMonth: Map<string, number> = new Map()
): PnlMonth[] {
  const byMonth = new Map<string, PnlMonth>(
    months.map((month) => [
      month,
      {
        month,
        revenue: 0,
        opexFixed: 0,
        opexVariable: 0,
        opexRecovery: 0,
        opexNet: 0,
        operatingIncome: 0,
        nonOpIncome: 0,
        nonOpExpense: 0,
        netIncome: 0,
        unclassifiedAmount: 0,
        debtService: 0,
        saved: savedByMonth.get(month) ?? 0,
        reviewCount: reviewByMonth.get(month) ?? 0,
        status: month >= currentMonth ? "OPEN" : (reviewByMonth.get(month) ?? 0) > 0 ? "PROVISIONAL" : "FINAL",
      } satisfies PnlMonth,
    ])
  );

  for (const row of rows) {
    const target = byMonth.get(monthKey(row.year_month));
    if (!target) continue;

    const amount = Number(row.signed_amount);

    if (row.account_code === "EXC_UNCLASSIFIED") {
      target.unclassifiedAmount += Math.abs(amount);
    } else if (row.account_code === "ALLOC_DEBT_SERVICE") {
      target.debtService -= amount;
    } else if (row.section === "REVENUE") {
      target.revenue += amount;
    } else if (row.section === "OPEX" && row.is_contra) {
      target.opexRecovery += amount;
    } else if (row.section === "OPEX" && row.cost_behavior === "FIXED") {
      target.opexFixed -= amount;
    } else if (row.section === "OPEX") {
      target.opexVariable -= amount;
    } else if (row.section === "NON_OP_INCOME") {
      target.nonOpIncome += amount;
    } else if (row.section === "NON_OP_EXPENSE") {
      target.nonOpExpense -= amount;
    }
  }

  for (const month of byMonth.values()) {
    month.opexNet = month.opexFixed + month.opexVariable - month.opexRecovery;
    month.operatingIncome = month.revenue - month.opexNet;
    month.netIncome = month.operatingIncome + month.nonOpIncome - month.nonOpExpense;
  }

  return months.map((month) => byMonth.get(month)!);
}

function buildRecommendations(report: Omit<FinanceReport, "recommendations">): Recommendation[] {
  const list: Recommendation[] = [];
  const { snapshot, kpi, loanSummary, investmentSummary, dataQuality, assetGroups } = report;

  // 기준치: 재무 시뮬레이션에서 저장한 목표 KPI (없으면 기본값)
  const targetOf = (code: KpiCode) => report.targets.find((target) => target.code === code)!.value;
  const emergencyTarget = targetOf("EMERGENCY_FUND_MONTHS");
  const emergencyComfort = Math.max(6, emergencyTarget * 2);
  const savingsTarget = targetOf("SAVINGS_RATE");
  const fixedLimit = targetOf("FIXED_COST_RATIO");

  if (dataQuality.reviewRequired > 0) {
    list.push({
      id: "data-review",
      tone: "info",
      title: `검토가 필요한 거래 ${dataQuality.reviewRequired}건이 있어요`,
      detail: "분류되지 않은 거래는 P&L에 들어가지 않아 지표가 실제와 다를 수 있습니다. 거래 검토에서 정리하면 리포트가 정확해집니다.",
      basis: `미분류 금액 합계 ${won(dataQuality.unclassifiedAmount)} (최근 ${TREND_MONTHS}개월)`,
    });
  }

  if (!snapshot) return list;

  // 1. 비상금
  if (kpi.emergencyFundMonths !== null) {
    const target = kpi.avgOpexNet * emergencyTarget;
    if (kpi.emergencyFundMonths < emergencyTarget) {
      const gap = target - snapshot.liquidAssets;
      const monthsToFill = kpi.avgNetIncome > 0 ? Math.ceil(gap / kpi.avgNetIncome) : null;
      list.push({
        id: "emergency-fund",
        tone: "warning",
        title: `비상금이 생활비 ${kpi.emergencyFundMonths.toFixed(1)}개월분이에요`,
        detail: `예상치 못한 지출에 대비해 최소 ${emergencyTarget}개월분(${won(target)})을 입출금 통장이나 파킹통장에 두는 것을 먼저 권합니다. 부족분 ${won(gap)}${monthsToFill ? `은 지금 저축 속도면 약 ${monthsToFill}개월` : ""}이 걸립니다.`,
        basis: `유동자산 ${won(snapshot.liquidAssets)} ÷ 최근 ${KPI_WINDOW_MONTHS}개월 평균 영업비용 ${won(kpi.avgOpexNet)}`,
      });
    } else if (kpi.emergencyFundMonths >= emergencyComfort) {
      const excess = snapshot.liquidAssets - kpi.avgOpexNet * emergencyComfort;
      list.push({
        id: "emergency-fund-excess",
        tone: "info",
        title: "입출금 통장에 필요 이상 돈이 머물러 있어요",
        detail: `비상금 ${emergencyComfort}개월분을 넘는 약 ${won(excess)}은 적금·채권형·적립식 투자 등 목적에 맞는 곳으로 옮기는 것을 검토해 보세요.`,
        basis: `비상금 ${kpi.emergencyFundMonths.toFixed(1)}개월분`,
      });
    } else {
      list.push({
        id: "emergency-fund-ok",
        tone: "success",
        title: `비상금 ${kpi.emergencyFundMonths.toFixed(1)}개월분을 확보했어요`,
        detail: `${emergencyTarget}~${emergencyComfort}개월 구간입니다. 이제 매달 생기는 여유자금을 저축·투자 쪽으로 배분해도 됩니다.`,
        basis: `유동자산 ${won(snapshot.liquidAssets)}`,
      });
    }
  }

  // 2. 저축률
  if (kpi.savingsRate !== null) {
    if (kpi.savingsRate < savingsTarget) {
      const needed = (savingsTarget - kpi.savingsRate) * kpi.avgRevenue;
      list.push({
        id: "savings-rate",
        tone: "warning",
        title: `저축률 ${percent(kpi.savingsRate)}, 목표 ${percent(savingsTarget)}에 못 미쳐요`,
        detail: `목표까지 월 ${won(needed)}을 더 남겨야 합니다. 변동비(식비·쇼핑 등)에서 줄일 항목을 거래내역에서 확인해 보세요.`,
        basis: `최근 ${KPI_WINDOW_MONTHS}개월 평균 순이익 ${won(kpi.avgNetIncome)} ÷ 평균 매출 ${won(kpi.avgRevenue)}`,
      });
    } else {
      list.push({
        id: "savings-rate-ok",
        tone: "success",
        title: `저축률 ${percent(kpi.savingsRate)}로 목표(${percent(savingsTarget)}) 이상이에요`,
        detail: `월 평균 ${won(kpi.avgNetIncome)}이 남고 있습니다. 이 돈이 어디로 가는지(적금·투자·상환) 정해 두면 자산이 더 빨리 늘어납니다.`,
        basis: `최근 ${KPI_WINDOW_MONTHS}개월 평균`,
      });
    }
  }

  // 3. 고정비
  if (kpi.fixedCostRatio !== null && kpi.fixedCostRatio > fixedLimit) {
    list.push({
      id: "fixed-cost",
      tone: "warning",
      title: `고정비가 매출의 ${percent(kpi.fixedCostRatio)}예요`,
      detail: "고정비는 한 번 줄이면 매달 효과가 납니다. 통신·보험·구독을 먼저 점검해 보세요.",
      basis: `고정비 한도 기준 ${percent(fixedLimit)}`,
    });
  }

  // 4. 부채
  if (loanSummary.totalBalance > 0 && loanSummary.weightedRate !== null) {
    if (loanSummary.weightedRate <= LOW_DEBT_RATE) {
      list.push({
        id: "debt-low-rate",
        tone: "info",
        title: `대출 금리가 평균 ${loanSummary.weightedRate.toFixed(2)}%로 낮아요`,
        detail: "이 정도 금리라면 남는 돈을 조기상환에 먼저 쓰기보다 비상금 확보와 저축·투자를 우선하는 편이 대체로 유리합니다. 정해진 상환 일정만 빠짐없이 지키세요.",
        basis: `대출 잔액 ${won(loanSummary.totalBalance)}, 월 이자 약 ${won(loanSummary.monthlyInterest)}`,
      });
    } else if (loanSummary.weightedRate >= HIGH_DEBT_RATE) {
      list.push({
        id: "debt-high-rate",
        tone: "warning",
        title: `대출 금리가 평균 ${loanSummary.weightedRate.toFixed(2)}%예요`,
        detail: "투자로 이 금리 이상을 꾸준히 내기는 어렵습니다. 비상금을 확보한 뒤 여유자금은 금리가 높은 대출부터 갚는 것을 권합니다.",
        basis: `대출 잔액 ${won(loanSummary.totalBalance)}`,
      });
    }
  }

  // 5. 투자
  const emergencyOk = kpi.emergencyFundMonths !== null && kpi.emergencyFundMonths >= emergencyTarget;
  if (investmentSummary.valuation <= 0) {
    list.push({
      id: "investment-none",
      tone: "info",
      title: "운용 중인 투자 자산이 없어요",
      detail: emergencyOk
        ? `비상금은 확보됐으니 월 여유자금(평균 ${won(kpi.avgNetIncome)}) 중 일정 비율을 정해 적립식으로 시작하는 것을 검토해 보세요. 금액과 상품은 투자 성향에 맞게 정하면 됩니다.`
        : "비상금을 먼저 채운 뒤 투자를 시작하는 순서를 권합니다. 비상금이 채워지면 이 항목이 다음 단계를 안내합니다.",
      basis: "뱅크샐러드 투자 현황 기준",
    });
  } else if (investmentSummary.returnRate !== null && investmentSummary.returnRate < 0) {
    list.push({
      id: "investment-loss",
      tone: "warning",
      title: `투자 수익률 ${investmentSummary.returnRate.toFixed(2)}%`,
      detail: "손실 중인 상품이 처음 투자한 이유와 기간에 아직 맞는지 점검해 보세요. 단기 등락만으로 매도를 결정하지는 마세요.",
      basis: `원금 ${won(investmentSummary.principal)} → 평가금 ${won(investmentSummary.valuation)}`,
    });
  }

  // 6. 감가자산 비중
  const movable = assetGroups.find((group) => group.label === "동산");
  if (movable && snapshot.totalAssets > 0 && movable.amount / snapshot.totalAssets >= 0.4) {
    list.push({
      id: "depreciating-assets",
      tone: "info",
      title: `자산의 ${percent(movable.amount / snapshot.totalAssets)}가 차량 같은 동산이에요`,
      detail: "동산은 시간이 지나면 가치가 줄고 바로 현금화하기 어렵습니다. 실제 재무 체력은 동산을 뺀 '금융 순자산'으로 보는 것이 정확합니다.",
      basis: `금융 순자산 ${won(snapshot.financialNetWorth)}`,
    });
  }

  if (dataQuality.corpCardOutstanding < 0) {
    list.push({
      id: "corp-card",
      tone: "info",
      title: `법카 정산을 아직 ${won(-dataQuality.corpCardOutstanding)} 덜 받았어요`,
      detail: "회사 정산이 들어오면 자동으로 맞춰집니다. 오래 남아 있으면 정산 신청을 확인해 보세요.",
      basis: "법카 대금 출금 − 회사 정산 입금 누계",
    });
  }

  const order = { warning: 0, info: 1, success: 2 };
  return list.sort((a, b) => order[a.tone] - order[b.tone]);
}

/* 적금·청약 계좌 입금 = 실제 저축액 (mark_savings_deposits와 같은 기준) */
async function loadSavedByMonth(supabase: SupabaseClient, userId: string, fromMonth: string, toMonth: string) {
  const { data, error } = await supabase
    .from("transactions")
    .select("transaction_date, amount, account_name")
    .eq("user_id", userId)
    .eq("include_in_ledger", true)
    .eq("source_type", "BANK")
    .eq("pnl_account_code", "ALLOC_SAVING")
    .gt("amount", 0)
    .or("account_name.ilike.%적금%,account_name.ilike.%청약%")
    .gte("transaction_date", `${fromMonth}-01`)
    .lt("transaction_date", `${addMonths(toMonth, 1)}-01`)
    .limit(1000);
  if (error) throw new Error(error.message);
  const byMonth = new Map<string, number>();
  for (const row of data ?? []) {
    const month = monthKey(row.transaction_date);
    byMonth.set(month, (byMonth.get(month) ?? 0) + Number(row.amount));
  }
  return byMonth;
}

async function loadReviewByMonth(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from("transactions")
    .select("transaction_date")
    .eq("user_id", userId)
    .eq("include_in_ledger", true)
    .eq("review_required", true)
    .limit(1000);
  if (error) throw new Error(error.message);
  const byMonth = new Map<string, number>();
  for (const row of data ?? []) {
    const month = monthKey(row.transaction_date);
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }
  return { byMonth, total: data?.length ?? 0 };
}

/*
 * 월말 잔액 역산: 최신 재무현황의 잔액에서 그 이후 거래를 되돌린다.
 *  - 현금(입출금 통장): 자유입출금 자산 합계 ↔ 적금·청약을 뺀 은행 계좌 거래
 *  - 저축 상품: 저축성 자산 합계 ↔ 적금·청약 계좌 거래
 * 거래 기록이 시작되기 전 달, 아직 오지 않은 달은 null.
 */
async function loadMonthEndBalances(supabase: SupabaseClient, userId: string, months: string[], currentMonth: string) {
  const empty = { cash: months.map(() => null as number | null), savings: months.map(() => null as number | null) };
  const { data: snapshot, error } = await supabase
    .from("asset_snapshots")
    .select("id, as_of_date")
    .eq("user_id", userId)
    .order("as_of_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!snapshot) return empty;

  const { data: items, error: itemError } = await supabase
    .from("asset_snapshot_items")
    .select("asset_class, amount")
    .eq("snapshot_id", snapshot.id)
    .eq("side", "ASSET")
    .in("asset_class", ["자유입출금 자산", "저축성 자산"]);
  if (itemError) throw new Error(itemError.message);
  const cashNow = (items ?? []).filter((row) => row.asset_class === "자유입출금 자산").reduce((sum, row) => sum + Number(row.amount), 0);
  const savingsNow = (items ?? []).filter((row) => row.asset_class === "저축성 자산").reduce((sum, row) => sum + Number(row.amount), 0);

  const asOf = String(snapshot.as_of_date);
  const rows: { transaction_date: string; amount: number | string; account_name: string | null }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error: txError } = await supabase
      .from("transactions")
      .select("transaction_date, amount, account_name")
      .eq("user_id", userId)
      .eq("source_system", "BANKSALAD")
      .eq("source_type", "BANK")
      .gte("transaction_date", `${months[0]}-01`)
      .lte("transaction_date", asOf)
      .order("id")
      .range(offset, offset + 999);
    if (txError) throw new Error(txError.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const { data: first } = await supabase
    .from("transactions")
    .select("transaction_date")
    .eq("user_id", userId)
    .eq("source_system", "BANKSALAD")
    .eq("source_type", "BANK")
    .order("transaction_date")
    .limit(1)
    .maybeSingle();
  const firstMonth = first ? String(first.transaction_date).slice(0, 7) : null;
  const isSavings = (name: string | null) => /(적금|청약)/.test(name ?? "");

  const cash: (number | null)[] = [];
  const savings: (number | null)[] = [];
  for (const month of months) {
    if (month > currentMonth || !firstMonth || month < firstMonth) {
      cash.push(null);
      savings.push(null);
      continue;
    }
    const monthEnd = `${addMonths(month, 1)}-01`;
    let cashAfter = 0;
    let savingsAfter = 0;
    for (const row of rows) {
      if (row.transaction_date < monthEnd) continue;
      if (isSavings(row.account_name)) savingsAfter += Number(row.amount);
      else cashAfter += Number(row.amount);
    }
    cash.push(cashNow - cashAfter);
    savings.push(savingsNow - savingsAfter);
  }
  return { cash, savings };
}

/* 대시보드용: 달력 연도 1~12월 P&L + 실제 저축액 + 월말 잔액 */
export async function loadYearPnl(supabase: SupabaseClient, userId: string, year: number) {
  const currentMonth = currentMonthKst();
  const months = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
  const [pnlResult, review, saved, firstTx, balances] = await Promise.all([
    supabase
      .from("v_monthly_pnl_live")
      .select("year_month, account_code, section, cost_behavior, is_contra, signed_amount")
      .eq("user_id", userId)
      .gte("year_month", `${months[0]}-01`)
      .lte("year_month", `${months[11]}-01`),
    loadReviewByMonth(supabase, userId),
    loadSavedByMonth(supabase, userId, months[0], months[11]),
    supabase
      .from("transactions")
      .select("transaction_date")
      .eq("user_id", userId)
      .eq("include_in_ledger", true)
      .order("transaction_date")
      .limit(1)
      .maybeSingle(),
    loadMonthEndBalances(supabase, userId, months, currentMonth),
  ]);
  if (pnlResult.error) throw new Error(pnlResult.error.message);
  const firstYear = firstTx.data ? Number(String(firstTx.data.transaction_date).slice(0, 4)) : year;
  const lastYear = Number(currentMonth.slice(0, 4));
  return {
    currentMonth,
    years: Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index),
    pnl: buildPnl((pnlResult.data ?? []) as PnlViewRow[], months, review.byMonth, currentMonth, saved),
    cashEnd: balances.cash,
    savingsEnd: balances.savings,
  };
}

export async function buildFinanceReport(supabase: SupabaseClient, userId: string): Promise<FinanceReport> {
  const currentMonth = currentMonthKst();
  const months = Array.from({ length: TREND_MONTHS }, (_, index) => addMonths(currentMonth, index - (TREND_MONTHS - 1)));

  const [snapshotResult, pnlResult, reviewResult, corpCardResult] = await Promise.all([
    supabase
      .from("asset_snapshots")
      .select("id, as_of_date, total_assets, total_liabilities, net_worth, liquid_assets, credit_score, credit_bureau")
      .eq("user_id", userId)
      .order("as_of_date", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("v_monthly_pnl_live")
      .select("year_month, account_code, section, cost_behavior, is_contra, signed_amount")
      .eq("user_id", userId)
      .gte("year_month", `${months[0]}-01`),
    supabase
      .from("transactions")
      .select("transaction_date")
      .eq("user_id", userId)
      .eq("include_in_ledger", true)
      .eq("review_required", true)
      .limit(5000),
    supabase
      .from("transactions")
      .select("amount")
      .eq("user_id", userId)
      .eq("include_in_ledger", true)
      .eq("pnl_account_code", "EXC_CORP_CARD"),
  ]);

  for (const result of [snapshotResult, pnlResult, reviewResult, corpCardResult]) {
    if (result.error) throw new Error(result.error.message);
  }

  const { data: targetRows, error: targetError } = await supabase
    .from("kpi_targets")
    .select("kpi_code, comparison, target_value, target_date, effective_from")
    .eq("user_id", userId)
    .order("effective_from", { ascending: false });
  if (targetError) throw new Error(targetError.message);

  // 코드별 가장 최근 목표만 사용
  const latestTargets = new Map<string, KpiTarget>();
  for (const row of targetRows ?? []) {
    if (latestTargets.has(row.kpi_code)) continue;
    latestTargets.set(row.kpi_code, {
      code: row.kpi_code as KpiCode,
      comparison: row.comparison,
      value: Number(row.target_value),
      targetDate: row.target_date ? String(row.target_date).slice(0, 7) : null,
    });
  }
  const targets = mergeTargets([...latestTargets.values()]);

  const reviewByMonth = new Map<string, number>();
  for (const row of reviewResult.data ?? []) {
    const month = monthKey(row.transaction_date);
    reviewByMonth.set(month, (reviewByMonth.get(month) ?? 0) + 1);
  }

  const snapshotRow = snapshotResult.data;

  let assetGroups: AssetGroup[] = [];
  let loans: LoanRow[] = [];
  let investments: InvestmentRow[] = [];

  if (snapshotRow) {
    const [itemsResult, loansResult, investmentsResult] = await Promise.all([
      supabase
        .from("asset_snapshot_items")
        .select("side, asset_class, product_name, amount, sort_order")
        .eq("snapshot_id", snapshotRow.id)
        .order("sort_order"),
      supabase
        .from("loan_snapshots")
        .select("lender, product_name, balance, interest_rate, matures_on")
        .eq("snapshot_id", snapshotRow.id)
        .order("balance", { ascending: false }),
      supabase
        .from("investment_snapshots")
        .select("institution, product_name, principal, valuation, return_rate")
        .eq("snapshot_id", snapshotRow.id),
    ]);

    for (const result of [itemsResult, loansResult, investmentsResult]) {
      if (result.error) throw new Error(result.error.message);
    }

    const groups = new Map<string, AssetGroup>();
    for (const item of itemsResult.data ?? []) {
      if (item.side !== "ASSET") continue;
      const amount = Number(item.amount);
      const group: AssetGroup = groups.get(item.asset_class) ?? { label: item.asset_class, amount: 0, items: [] };
      group.amount += amount;
      if (amount !== 0) group.items.push({ name: item.product_name, amount });
      groups.set(item.asset_class, group);
    }
    assetGroups = [...groups.values()]
      .filter((group) => group.amount > 0)
      .map((group) => ({ ...group, label: group.label.replace(/\s*자산$/, "") }))
      .sort((a, b) => b.amount - a.amount);

    loans = (loansResult.data ?? []).map((row) => ({
      lender: row.lender,
      productName: row.product_name,
      balance: Number(row.balance ?? 0),
      interestRate: row.interest_rate === null ? null : Number(row.interest_rate),
      maturesOn: row.matures_on,
    }));

    investments = (investmentsResult.data ?? []).map((row) => ({
      institution: row.institution,
      productName: row.product_name,
      principal: Number(row.principal ?? 0),
      valuation: Number(row.valuation ?? 0),
      returnRate: row.return_rate === null ? null : Number(row.return_rate),
    }));
  }

  // API 연동 투자(업비트 등): 뱅크샐러드 재무현황에 없는 자산이므로 투자·총자산에 더한다
  const { positions: brokerPositions } = await loadBrokerPositions(supabase, userId);
  for (const position of brokerPositions) {
    for (const holding of position.holdings) {
      investments.push({
        institution: brokerLabel(position.broker),
        productName: `${holding.name} (${holding.symbol})`,
        principal: holding.principal,
        valuation: holding.valuation ?? 0,
        returnRate: holding.returnRate,
      });
    }
  }
  const brokerAssets = brokerPositions.reduce((sum, row) => sum + row.valuation + row.cash, 0);

  const movableAmount = assetGroups.find((group) => group.label === "동산")?.amount ?? 0;
  const snapshot = snapshotRow
    ? {
        asOfDate: snapshotRow.as_of_date,
        totalAssets: Number(snapshotRow.total_assets) + brokerAssets,
        totalLiabilities: Number(snapshotRow.total_liabilities),
        netWorth: Number(snapshotRow.net_worth) + brokerAssets,
        liquidAssets: Number(snapshotRow.liquid_assets),
        financialNetWorth: Number(snapshotRow.net_worth) + brokerAssets - movableAmount,
        creditScore: snapshotRow.credit_score,
        creditBureau: snapshotRow.credit_bureau,
      }
    : null;

  const loanTotal = loans.reduce((sum, loan) => sum + loan.balance, 0);
  const ratedLoans = loans.filter((loan) => loan.interestRate !== null);
  const ratedBalance = ratedLoans.reduce((sum, loan) => sum + loan.balance, 0);
  const weightedRate = ratedBalance > 0
    ? ratedLoans.reduce((sum, loan) => sum + loan.balance * (loan.interestRate ?? 0), 0) / ratedBalance
    : null;

  const invPrincipal = investments.reduce((sum, row) => sum + row.principal, 0);
  const invValuation = investments.reduce((sum, row) => sum + row.valuation, 0);

  const savedByMonth = await loadSavedByMonth(supabase, userId, months[0], months[months.length - 1]);
  const pnl = buildPnl((pnlResult.data ?? []) as PnlViewRow[], months, reviewByMonth, currentMonth, savedByMonth);

  const groupAmount = (label: string) => assetGroups.find((group) => group.label === label)?.amount ?? 0;
  const liquid = snapshot?.liquidAssets ?? 0;
  const assetBuckets: AssetBuckets = {
    liquid,
    savings: groupAmount("저축성"),
    invest: groupAmount("투자성") + brokerAssets,
    movable: movableAmount,
    other: Math.max(
      0,
      (snapshot?.totalAssets ?? 0) - liquid - groupAmount("저축성") - groupAmount("투자성") - movableAmount
    ),
  };

  // 이번 달은 진행 중이므로 제외하고, 매출이 있는 최근 달로 KPI를 계산
  const closedMonths = pnl.filter((row) => row.month < currentMonth && row.revenue > 0);
  const window = closedMonths.slice(-KPI_WINDOW_MONTHS);
  const avgRevenue = average(window.map((row) => row.revenue));

  // 세금처럼 1년에 몇 번만 나가는 계정은 3개월 평균 대신 최근 12개월 합계 ÷ 12
  const pnlRows = (pnlResult.data ?? []) as PnlViewRow[];
  const windowSet = new Set(window.map((row) => row.month));
  const annualizedRows = pnlRows.filter((row) => ANNUALIZED_ACCOUNTS.has(row.account_code));
  const annualAvg = -annualizedRows.reduce((sum, row) => sum + Number(row.signed_amount), 0) / TREND_MONTHS;
  const windowAnnualizedAvg = window.length
    ? -annualizedRows
        .filter((row) => windowSet.has(monthKey(row.year_month)))
        .reduce((sum, row) => sum + Number(row.signed_amount), 0) / window.length
    : 0;
  const annualizedDelta = window.length ? annualAvg - windowAnnualizedAvg : 0;

  const avgOpexNet = average(window.map((row) => row.opexNet)) + annualizedDelta;
  const avgNetIncome = average(window.map((row) => row.netIncome)) - annualizedDelta;
  const avgFixed = average(window.map((row) => row.opexFixed)) + annualizedDelta;
  const windowReviewCount = window.reduce((sum, row) => sum + row.reviewCount, 0);

  const base = {
    generatedAt: new Date().toISOString(),
    currentMonth,
    targets,
    assetBuckets,
    snapshot,
    assetGroups,
    loans,
    loanSummary: {
      totalBalance: loanTotal,
      weightedRate,
      monthlyInterest: weightedRate === null ? 0 : (ratedBalance * weightedRate) / 100 / 12,
    },
    investments,
    investmentSummary: {
      principal: invPrincipal,
      valuation: invValuation,
      returnRate: invPrincipal > 0 ? ((invValuation - invPrincipal) / invPrincipal) * 100 : null,
    },
    pnl,
    kpiWindow: window.map((row) => row.month),
    kpi: {
      avgRevenue,
      avgOpexNet,
      avgNetIncome,
      avgOpexFixed: avgFixed,
      // 비용회수(환불·더치페이 등)는 변동비에서 차감
      avgOpexVariable: average(window.map((row) => row.opexVariable - row.opexRecovery)),
      // 정기 상환액: 목돈 조기상환에 휘둘리지 않도록 최근 6개월 중앙값
      avgDebtService: median(pnl.filter((row) => row.month < currentMonth).slice(-6).map((row) => row.debtService)),
      status: windowReviewCount > 0 ? ("PROVISIONAL" as const) : ("FINAL" as const),
      windowReviewCount,
      savingsRate: avgRevenue > 0 ? avgNetIncome / avgRevenue : null,
      fixedCostRatio: avgRevenue > 0 ? avgFixed / avgRevenue : null,
      monthlySaving: avgNetIncome,
      variableCostRatio: avgRevenue > 0 ? average(window.map((row) => row.opexVariable - row.opexRecovery)) / avgRevenue : null,
      emergencyFundMonths: snapshot && avgOpexNet > 0 ? snapshot.liquidAssets / avgOpexNet : null,
      debtToAsset: snapshot && snapshot.totalAssets > 0 ? snapshot.totalLiabilities / snapshot.totalAssets : null,
    },
    dataQuality: {
      reviewRequired: reviewResult.data?.length ?? 0,
      unclassifiedAmount: pnl.reduce((sum, row) => sum + row.unclassifiedAmount, 0),
      corpCardOutstanding: (corpCardResult.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0),
    },
  };

  return { ...base, recommendations: buildRecommendations(base) };
}
