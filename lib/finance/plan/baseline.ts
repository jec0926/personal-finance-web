import type { FinanceReport } from "../report/build-report";
import { addMonths, type Baseline } from "./simulate";

/* 시뮬레이션 출발점: 최근 재무현황 + 최근 3개월 평균 */
export function buildBaseline(report: FinanceReport): Baseline | null {
  if (!report.snapshot) return null;
  return {
    startMonth: addMonths(report.currentMonth, 1),
    windowMonths: report.kpiWindow,
    revenue: report.kpi.avgRevenue,
    opexFixed: report.kpi.avgOpexFixed,
    opexVariable: report.kpi.avgOpexVariable,
    debtService: report.kpi.avgDebtService,
    liquid: report.assetBuckets.liquid,
    savings: report.assetBuckets.savings,
    invest: report.assetBuckets.invest,
    movable: report.assetBuckets.movable,
    otherAssets: report.assetBuckets.other,
    debt: report.loanSummary.totalBalance || report.snapshot.totalLiabilities,
    debtRate: report.loanSummary.weightedRate ?? 0,
  };
}
