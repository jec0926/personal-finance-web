/*
 * =========================================================
 * 재무 시뮬레이션 (서버·브라우저 공용 순수 함수)
 *
 * 출발점: 최근 뱅크샐러드 재무현황 + 마감된 최근 3개월 평균 P&L
 * 매달:
 *   매출(급여)          매년 1월 연봉 인상률 반영
 *   생활비(고정/변동)    물가상승률·생활비 조정률 반영
 *   할부·정기 지출       일정이 끝난 다음 달부터 빠짐
 *   대출 상환            월 상환액(원리금)을 잔액이 0이 될 때까지
 *   남는 돈              비상금 목표까지 입출금 통장 → 넘치면 저축/투자/조기상환 비율대로
 * KPI 정의는 리포트와 같다 (저축률 = 순이익 ÷ 매출, 대출 상환은 손익이 아닌 배분).
 * =========================================================
 */

export type KpiCode =
  | "SAVINGS_RATE"
  | "MONTHLY_SAVING"
  | "FIXED_COST_RATIO"
  | "VARIABLE_COST_RATIO"
  | "EMERGENCY_FUND_MONTHS"
  | "DEBT_TO_ASSET"
  | "FINANCIAL_NET_WORTH"
  | "NET_WORTH";

export type KpiTarget = {
  code: KpiCode;
  comparison: "GTE" | "LTE";
  value: number;
  targetDate: string | null; // YYYY-MM
};

export const KPI_META: Record<KpiCode, { label: string; unit: "ratio" | "months" | "won"; comparison: "GTE" | "LTE"; help: string }> = {
  SAVINGS_RATE: { label: "저축률", unit: "ratio", comparison: "GTE", help: "순이익 ÷ 매출" },
  MONTHLY_SAVING: { label: "월 저축 여력", unit: "won", comparison: "GTE", help: "순이익(매출 − 생활비 + 영업외)" },
  FIXED_COST_RATIO: { label: "고정비율", unit: "ratio", comparison: "LTE", help: "고정비 ÷ 매출" },
  VARIABLE_COST_RATIO: { label: "변동비율", unit: "ratio", comparison: "LTE", help: "변동비(환불 등 차감) ÷ 매출" },
  EMERGENCY_FUND_MONTHS: { label: "비상금", unit: "months", comparison: "GTE", help: "유동자산 ÷ 월 생활비" },
  DEBT_TO_ASSET: { label: "부채비율", unit: "ratio", comparison: "LTE", help: "부채 ÷ 자산" },
  FINANCIAL_NET_WORTH: { label: "금융 순자산", unit: "won", comparison: "GTE", help: "차량 등 동산을 뺀 순자산" },
  NET_WORTH: { label: "순자산", unit: "won", comparison: "GTE", help: "총자산 − 총부채" },
};

/* 화면에서 관리하는 핵심 지표: 저축률 · 고정비율 · 변동비율 (나머지는 내부 계산용) */
export const KPI_ORDER: KpiCode[] = ["SAVINGS_RATE", "MONTHLY_SAVING", "FIXED_COST_RATIO", "VARIABLE_COST_RATIO"];

export const DEFAULT_TARGETS: KpiTarget[] = [
  { code: "SAVINGS_RATE", comparison: "GTE", value: 0.58, targetDate: null },
  { code: "MONTHLY_SAVING", comparison: "GTE", value: 2000000, targetDate: null },
  { code: "FIXED_COST_RATIO", comparison: "LTE", value: 0.5, targetDate: null },
  { code: "VARIABLE_COST_RATIO", comparison: "LTE", value: 0.4, targetDate: null },
  { code: "EMERGENCY_FUND_MONTHS", comparison: "GTE", value: 3, targetDate: null },
  { code: "DEBT_TO_ASSET", comparison: "LTE", value: 1, targetDate: null },
  { code: "FINANCIAL_NET_WORTH", comparison: "GTE", value: 0, targetDate: null },
  { code: "NET_WORTH", comparison: "GTE", value: 0, targetDate: null },
];

export function mergeTargets(saved: KpiTarget[]): KpiTarget[] {
  return DEFAULT_TARGETS.map((target) => saved.find((row) => row.code === target.code) ?? target);
}

export type Obligation = {
  id?: string;
  name: string;
  kind: "INSTALLMENT" | "SUBSCRIPTION" | "OTHER";
  monthlyAmount: number;
  startMonth: string; // YYYY-MM
  endMonth: string | null; // YYYY-MM, null = 끝나지 않음
};

export type Baseline = {
  startMonth: string; // 시뮬레이션 첫 달 (YYYY-MM)
  windowMonths: string[]; // 평균을 낸 달
  revenue: number;
  opexFixed: number; // 할부·정기 지출 포함 평균
  opexVariable: number;
  debtService: number; // 월 대출 상환(원리금)
  liquid: number;
  savings: number;
  invest: number;
  movable: number;
  otherAssets: number;
  debt: number;
  debtRate: number; // 연 %
};

export type ScenarioParams = {
  salaryGrowthPct: number;
  livingCostChangePct: number;
  inflationPct: number;
  extraIncomeMonthly: number; // 멘토링·부업 등 매달 평균적으로 들어오는 추가 매출
  bonusAnnual: number; // 연간 성과급·상여 (지급 월에 한 번)
  bonusMonth: number; // 1~12
  promotionStartYear: number; // 첫 승진 연도 (0이면 승진 없음)
  promotionIntervalYears: number; // 이후 승진 주기 (년)
  promotionRaisePct: number; // 승진 시 추가 인상률 (%)
  allocSavingsPct: number;
  allocInvestPct: number;
  allocPrepayPct: number;
  savingsReturnPct: number;
  investReturnPct: number;
  movableDepreciationPct: number;
};

export const DEFAULT_PARAMS: ScenarioParams = {
  salaryGrowthPct: 3,
  livingCostChangePct: 0,
  inflationPct: 2,
  extraIncomeMonthly: 0,
  bonusAnnual: 0,
  bonusMonth: 1,
  promotionStartYear: 0,
  promotionIntervalYears: 3,
  promotionRaisePct: 0,
  allocSavingsPct: 50,
  allocInvestPct: 50,
  allocPrepayPct: 0,
  savingsReturnPct: 3,
  investReturnPct: 5,
  movableDepreciationPct: 15,
};

/** 1월에 승진(직급 상승)이 반영되는 해인지 */
export function isPromotionYear(params: ScenarioParams, year: number) {
  const start = Math.round(params.promotionStartYear);
  if (!start || params.promotionRaisePct === 0 || year < start) return false;
  const interval = Math.max(1, Math.round(params.promotionIntervalYears));
  return (year - start) % interval === 0;
}

export const PRESET_SCENARIOS: { name: string; params: ScenarioParams }[] = [
  { name: "현재 유지", params: DEFAULT_PARAMS },
  { name: "생활비 10% 절감", params: { ...DEFAULT_PARAMS, livingCostChangePct: -10 } },
  { name: "학자금 조기상환", params: { ...DEFAULT_PARAMS, allocSavingsPct: 30, allocInvestPct: 0, allocPrepayPct: 70 } },
];

export type SimMonth = {
  month: string;
  revenue: number; // 급여 + 추가 매출 + (지급 월이면) 성과급
  salary: number;
  otherRevenue: number;
  financialIncome: number; // 저축 이자 + 투자 수익 (자산에 쌓임)
  opexFixed: number;
  opexVariable: number;
  obligations: number;
  opex: number;
  netIncome: number;
  debtPayment: number;
  liquid: number;
  savings: number;
  invest: number;
  movable: number;
  debt: number;
  totalAssets: number;
  netWorth: number;
  financialNetWorth: number;
  kpi: Record<KpiCode, number | null>;
};

export function addMonths(month: string, delta: number) {
  const [year, mon] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function isActive(obligation: Obligation, month: string) {
  return obligation.startMonth <= month && (!obligation.endMonth || month <= obligation.endMonth);
}

function isFixedKind(obligation: Obligation) {
  return obligation.kind !== "INSTALLMENT";
}

/* 평균 기간에 이미 들어 있던 할부·정기 지출 (기본 생활비에서 빼고, 일정대로 다시 더한다) */
function obligationsInWindow(obligations: Obligation[], windowMonths: string[], fixed: boolean) {
  if (windowMonths.length === 0) return 0;
  const total = windowMonths.reduce(
    (sum, month) =>
      sum +
      obligations
        .filter((row) => isFixedKind(row) === fixed && isActive(row, month))
        .reduce((acc, row) => acc + row.monthlyAmount, 0),
    0
  );
  return total / windowMonths.length;
}

/* 비율 KPI는 성과급을 12개월로 나눈 월평균 매출 기준 (지급 월에만 튀지 않도록) */
function kpiOf(row: Omit<SimMonth, "kpi">, kpiRevenue: number): Record<KpiCode, number | null> {
  return {
    SAVINGS_RATE: kpiRevenue > 0 ? (kpiRevenue - row.opex) / kpiRevenue : null,
    MONTHLY_SAVING: kpiRevenue - row.opex,
    FIXED_COST_RATIO: kpiRevenue > 0 ? row.opexFixed / kpiRevenue : null,
    VARIABLE_COST_RATIO: kpiRevenue > 0 ? row.opexVariable / kpiRevenue : null,
    EMERGENCY_FUND_MONTHS: row.opex > 0 ? row.liquid / row.opex : null,
    DEBT_TO_ASSET: row.totalAssets > 0 ? row.debt / row.totalAssets : null,
    FINANCIAL_NET_WORTH: row.financialNetWorth,
    NET_WORTH: row.netWorth,
  };
}

export function simulate(
  baseline: Baseline,
  obligations: Obligation[],
  params: ScenarioParams,
  targets: KpiTarget[],
  horizonMonths = 60
): SimMonth[] {
  const emergencyMonths =
    targets.find((target) => target.code === "EMERGENCY_FUND_MONTHS")?.value ?? 3;

  const baseFixed = Math.max(0, baseline.opexFixed - obligationsInWindow(obligations, baseline.windowMonths, true));
  const baseVariable = Math.max(0, baseline.opexVariable - obligationsInWindow(obligations, baseline.windowMonths, false));

  let salary = baseline.revenue;
  let liquid = baseline.liquid;
  let savings = baseline.savings + baseline.otherAssets;
  let invest = baseline.invest;
  let movable = baseline.movable;
  let debt = baseline.debt;

  const allocTotal = params.allocSavingsPct + params.allocInvestPct + params.allocPrepayPct;
  const scale = allocTotal > 100 ? 100 / allocTotal : 1;
  const savingsShare = (params.allocSavingsPct * scale) / 100;
  const investShare = (params.allocInvestPct * scale) / 100;
  const prepayShare = (params.allocPrepayPct * scale) / 100;

  const rows: SimMonth[] = [];

  for (let index = 0; index < horizonMonths; index += 1) {
    const month = addMonths(baseline.startMonth, index);

    if (index > 0 && month.endsWith("-01")) {
      salary *= 1 + params.salaryGrowthPct / 100;
      if (isPromotionYear(params, Number(month.slice(0, 4)))) {
        salary *= 1 + params.promotionRaisePct / 100;
      }
    }

    const priceFactor = Math.pow(1 + params.inflationPct / 100, index / 12);
    const fixedObligations = obligations
      .filter((row) => isFixedKind(row) && isActive(row, month))
      .reduce((sum, row) => sum + row.monthlyAmount, 0);
    const variableObligations = obligations
      .filter((row) => !isFixedKind(row) && isActive(row, month))
      .reduce((sum, row) => sum + row.monthlyAmount, 0);

    const opexFixed = baseFixed * priceFactor + fixedObligations;
    const opexVariable =
      baseVariable * priceFactor * (1 + params.livingCostChangePct / 100) + variableObligations;
    const opex = opexFixed + opexVariable;
    const bonus = Number(month.slice(5)) === Math.round(params.bonusMonth) ? params.bonusAnnual : 0;
    const otherRevenue = params.extraIncomeMonthly + bonus;
    const revenue = salary + otherRevenue;
    const kpiRevenue = salary + params.extraIncomeMonthly + params.bonusAnnual / 12;
    const netIncome = revenue - opex;

    // 이자 → 정해진 상환
    const interest = (debt * baseline.debtRate) / 100 / 12;
    const debtPayment = debt > 0 ? Math.min(baseline.debtService, debt + interest) : 0;
    debt = Math.max(0, debt + interest - debtPayment);

    // 남는 현금 배분
    let surplus = netIncome - debtPayment;
    if (surplus > 0) {
      const emergencyGap = Math.max(0, emergencyMonths * opex - liquid);
      const toLiquid = Math.min(surplus, emergencyGap);
      liquid += toLiquid;
      surplus -= toLiquid;

      const toSavings = surplus * savingsShare;
      const toInvest = surplus * investShare;
      const toPrepay = Math.min(debt, surplus * prepayShare);
      savings += toSavings;
      invest += toInvest;
      debt -= toPrepay;
      liquid += surplus - toSavings - toInvest - toPrepay;
    } else {
      liquid += surplus;
    }

    const savingsGain = savings * (params.savingsReturnPct / 100 / 12);
    const investGain = invest * (params.investReturnPct / 100 / 12);
    savings += savingsGain;
    invest += investGain;
    movable *= 1 - params.movableDepreciationPct / 100 / 12;

    const totalAssets = liquid + savings + invest + movable;
    const financialNetWorth = liquid + savings + invest - debt;
    const row = {
      month,
      revenue,
      salary,
      otherRevenue,
      financialIncome: savingsGain + investGain,
      opexFixed,
      opexVariable,
      obligations: fixedObligations + variableObligations,
      opex,
      netIncome,
      debtPayment,
      liquid,
      savings,
      invest,
      movable,
      debt,
      totalAssets,
      netWorth: financialNetWorth + movable,
      financialNetWorth,
    };
    rows.push({ ...row, kpi: kpiOf(row, kpiRevenue) });
  }

  return rows;
}

export function meetsTarget(value: number | null, target: KpiTarget) {
  if (value === null) return false;
  return target.comparison === "GTE" ? value >= target.value : value <= target.value;
}

/* 목표를 처음 달성하는 달 (없으면 null) */
export function reachMonth(rows: SimMonth[], target: KpiTarget) {
  return rows.find((row) => meetsTarget(row.kpi[target.code], target))?.month ?? null;
}

export function formatKpi(code: KpiCode, value: number | null) {
  if (value === null || Number.isNaN(value)) return "-";
  const unit = KPI_META[code].unit;
  if (unit === "ratio") return `${(value * 100).toFixed(1)}%`;
  if (unit === "months") return `${value.toFixed(1)}개월`;
  const man = Math.round(value / 10000);
  return `${man.toLocaleString("ko-KR")}만원`;
}
