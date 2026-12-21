import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadBrokerPositions } from "../finance/invest/holdings";
import { buildPortfolio } from "../finance/invest/portfolio";
import { buildBaseline } from "../finance/plan/baseline";
import { buildCostBreakdown } from "../finance/plan/cost-breakdown";
import {
  DEFAULT_PARAMS,
  KPI_META,
  type Obligation,
  type ScenarioParams,
  simulate,
} from "../finance/plan/simulate";
import { buildFinanceReport, loadYearPnl, type PnlMonth } from "../finance/report/build-report";

/*
 * =========================================================
 * 챗봇에 보낼 '지금 보고 있는 화면' 맥락
 *
 * - 서버가 직접 만든 집계 숫자만 보낸다.
 * - 거래처 이름, 계좌·상품 이름, 개별 거래는 보내지 않는다.
 * - 화면별로 필요한 숫자를 더 붙인다 (대시보드 연도, 시뮬레이션 시나리오 등).
 * =========================================================
 */

export type ChatPage = {
  pathname: string;
  year?: number | null;
  /* 시뮬레이션 화면에서 지금 편집 중인 시나리오 (저장 전 값 포함) */
  scenarios?: { name: string; params: Partial<ScenarioParams> }[] | null;
};

const PAGE_LABELS: { prefix: string; label: string }[] = [
  { prefix: "/report", label: "리포트 (저축 목표·KPI·월별 손익)" },
  { prefix: "/invest/portfolio", label: "종합 포트폴리오 (현금·적금·주식·코인 비중과 목표 비중)" },
  { prefix: "/plan/simulation", label: "재무 시뮬레이션 (시나리오별 5년 전망)" },
  { prefix: "/plan/model", label: "월별 계획표" },
  { prefix: "/finance/transactions", label: "거래내역" },
  { prefix: "/finance/close", label: "월마감" },
  { prefix: "/finance/review", label: "거래 검토" },
  { prefix: "/finance/upload", label: "데이터 수집" },
  { prefix: "/finance/categories", label: "카테고리 설정" },
  { prefix: "/finance/rules", label: "자동분류 규칙" },
];

export function pageLabel(pathname: string) {
  if (pathname === "/") return "대시보드 (연간 생활·투자 손익 선그래프)";
  return PAGE_LABELS.find((row) => pathname.startsWith(row.prefix))?.label ?? "기타 화면";
}

const won = (value: number | null | undefined) =>
  value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value);
const pct = (value: number | null | undefined) =>
  value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 1000) / 10;

function pnlRow(row: PnlMonth) {
  return {
    month: row.month,
    status: row.status,
    revenue: won(row.revenue),
    fixedCost: won(row.opexFixed),
    variableCostNet: won(row.opexVariable - row.opexRecovery),
    nonOperatingNet: won(row.nonOpIncome - row.nonOpExpense),
    netIncome: won(row.netIncome),
    savingsDeposit: won(row.saved),
  };
}

function sanitizeParams(params: Partial<ScenarioParams> | undefined): ScenarioParams {
  const merged: ScenarioParams = { ...DEFAULT_PARAMS };
  for (const key of Object.keys(DEFAULT_PARAMS) as (keyof ScenarioParams)[]) {
    const value = Number(params?.[key]);
    if (Number.isFinite(value)) merged[key] = value;
  }
  return merged;
}

export async function buildChatContext(supabase: SupabaseClient, userId: string, page: ChatPage) {
  const report = await buildFinanceReport(supabase, userId);
  const pathname = page.pathname || "/";

  const core = {
    today: new Date().toISOString().slice(0, 10),
    currentMonth: report.currentMonth,
    page: pageLabel(pathname),
    definitions:
      "매출=근로소득(급여·상여·부수입), 고정비=주거·공과금·세금·통신·보험·교통·자동차, 변동비=그 외 생활비(환급 차감), " +
      "영업외=금융소득·지원금 등, 순이익=저축 여력, 저축률=순이익÷매출, 적금·청약 입금은 비용이 아니라 저축(배분)",
    kpiWindow: report.kpiWindow,
    kpiStatus: report.kpi.status,
    kpi: {
      savingsRatePct: pct(report.kpi.savingsRate),
      monthlySaving: won(report.kpi.monthlySaving),
      fixedCostRatioPct: pct(report.kpi.fixedCostRatio),
      variableCostRatioPct: pct(report.kpi.variableCostRatio),
      avgRevenue: won(report.kpi.avgRevenue),
      avgFixedCost: won(report.kpi.avgOpexFixed),
      avgVariableCost: won(report.kpi.avgOpexVariable),
      emergencyFundMonths: report.kpi.emergencyFundMonths === null ? null : Math.round(report.kpi.emergencyFundMonths * 10) / 10,
    },
    targets: report.targets.map((target) => ({
      kpi: KPI_META[target.code].label,
      rule: target.comparison === "GTE" ? "이상" : "이하",
      value: KPI_META[target.code].unit === "ratio" ? `${Math.round(target.value * 1000) / 10}%` : target.value,
      by: target.targetDate,
    })),
    recentPnl: report.pnl.slice(-6).map(pnlRow),
    balance: report.snapshot
      ? {
          asOf: report.snapshot.asOfDate,
          liquidAssets: won(report.snapshot.liquidAssets),
          savingsProducts: won(report.assetBuckets.savings),
          investments: won(report.assetBuckets.invest),
          totalAssets: won(report.snapshot.totalAssets),
          debt: won(report.loanSummary.totalBalance),
          debtRatePct: report.loanSummary.weightedRate,
          financialNetWorth: won(report.snapshot.financialNetWorth),
          netWorth: won(report.snapshot.netWorth),
        }
      : null,
    dataQuality: { reviewRequired: report.dataQuality.reviewRequired },
  };

  const detail: Record<string, unknown> = {};

  if (pathname === "/") {
    const year = page.year && page.year > 2000 && page.year < 2100 ? page.year : Number(report.currentMonth.slice(0, 4));
    const [yearPnl, brokers] = await Promise.all([
      loadYearPnl(supabase, userId, year),
      loadBrokerPositions(supabase, userId),
    ]);
    detail.dashboardYear = year;
    detail.yearPnl = yearPnl.pnl.map((row, index) => ({
      ...pnlRow(row),
      cashEndOfMonth: won(yearPnl.cashEnd[index]),
      savingsBalanceEndOfMonth: won(yearPnl.savingsEnd[index]),
    }));
    detail.investments = brokers.positions.map((position) => ({
      broker: position.broker,
      principal: won(position.principal),
      valuation: won(position.valuation),
      returnRatePct: position.returnRate === null ? null : Math.round(position.returnRate * 10) / 10,
      holdings: position.holdings.map((holding) => ({
        symbol: holding.symbol,
        principal: won(holding.principal),
        valuation: won(holding.valuation),
        returnRatePct: holding.returnRate === null ? null : Math.round(holding.returnRate * 10) / 10,
      })),
    }));
  }

  if (pathname.startsWith("/invest/portfolio")) {
    const portfolio = await buildPortfolio(supabase, userId);
    detail.portfolio = {
      total: won(portfolio.total),
      note: "차량 등 동산 제외. 리밸런싱(+)은 더 넣을 금액, (−)는 뺄 금액",
      investedPrincipal: won(portfolio.invested.principal),
      investedValuation: won(portfolio.invested.valuation),
      investedReturnPct: portfolio.invested.returnRate === null ? null : Math.round(portfolio.invested.returnRate * 10) / 10,
      classes: portfolio.classes.map((row) => ({
        assetClass: row.label,
        amount: won(row.amount),
        weightPct: Math.round(row.weight * 1000) / 10,
        targetPct: row.targetPct,
        rebalance: row.rebalance === null ? null : won(row.rebalance),
        returnRatePct: row.returnRate === null ? null : Math.round(row.returnRate * 10) / 10,
        // 계좌·상품 이름은 보내지 않는다. 종목은 공개 티커와 유형만
        holdings: row.items
          .filter((item) => item.symbol)
          .map((item) => ({
            symbol: item.symbol,
            type: item.type,
            principal: won(item.principal),
            valuation: won(item.amount),
            returnRatePct: item.returnRate === null ? null : Math.round(item.returnRate * 10) / 10,
          })),
        otherAccounts: row.items.filter((item) => !item.symbol).length,
      })),
      dataAsOf: portfolio.sources.map((source) => ({ source: source.kind === "BANKSALAD" ? "bank-snapshot" : source.label, asOf: source.asOf })),
    };
  }

  if (pathname.startsWith("/report") || pathname.startsWith("/plan")) {
    const costs = await buildCostBreakdown(supabase, userId, report.kpiWindow, report.currentMonth);
    detail.costBreakdown = {
      months: costs.months,
      accounts: costs.accounts.map((account) => {
        const byCategory = new Map<string, number>();
        for (const item of account.items) {
          const key = item.category ?? "기타";
          byCategory.set(key, (byCategory.get(key) ?? 0) + item.average);
        }
        return {
          account: account.name,
          behavior: account.behavior,
          monthlyAverage: won(account.average),
          annualized: account.annualized,
          topCategories: [...byCategory.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([category, average]) => ({ category, monthlyAverage: won(average) })),
        };
      }),
    };
  }

  if (pathname.startsWith("/plan/simulation")) {
    const baseline = buildBaseline(report);
    let scenarios = (page.scenarios ?? []).slice(0, 3).map((row) => ({
      name: String(row.name ?? "시나리오").slice(0, 40),
      params: sanitizeParams(row.params),
    }));
    if (!scenarios.length) {
      const { data } = await supabase
        .from("plan_scenarios")
        .select("name, params")
        .eq("user_id", userId)
        .order("sort_order");
      scenarios = (data ?? []).map((row) => ({ name: row.name as string, params: sanitizeParams(row.params as Partial<ScenarioParams>) }));
    }

    const { data: obligationRows } = await supabase
      .from("plan_obligations")
      .select("id, name, kind, monthly_amount, start_month, end_month")
      .eq("user_id", userId)
      .eq("is_active", true);
    const obligations: Obligation[] = (obligationRows ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      kind: row.kind as Obligation["kind"],
      monthlyAmount: Number(row.monthly_amount),
      startMonth: String(row.start_month).slice(0, 7),
      endMonth: row.end_month ? String(row.end_month).slice(0, 7) : null,
    }));

    detail.obligations = obligations.map((row) => ({ kind: row.kind, monthlyAmount: won(row.monthlyAmount), from: row.startMonth, to: row.endMonth }));

    if (baseline) {
      detail.simulationBaseline = {
        startMonth: baseline.startMonth,
        monthlyRevenue: won(baseline.revenue),
        monthlyFixed: won(baseline.opexFixed),
        monthlyVariable: won(baseline.opexVariable),
        liquid: won(baseline.liquid),
        savings: won(baseline.savings + baseline.otherAssets),
        invest: won(baseline.invest),
        debt: won(baseline.debt),
      };
      detail.scenarios = scenarios.map((scenario) => {
        const rows = simulate(baseline, obligations, scenario.params, report.targets);
        const years = new Map<string, { salary: number; revenue: number; opex: number; net: number; last: (typeof rows)[number] }>();
        for (const row of rows) {
          const key = row.month.slice(0, 4);
          const current = years.get(key) ?? { salary: 0, revenue: 0, opex: 0, net: 0, last: row };
          current.salary += row.salary;
          current.revenue += row.revenue;
          current.opex += row.opex;
          current.net += row.netIncome;
          current.last = row;
          years.set(key, current);
        }
        return {
          name: scenario.name,
          params: scenario.params,
          yearly: [...years.entries()].map(([year, value]) => ({
            year,
            salary: won(value.salary),
            revenue: won(value.revenue),
            livingCost: won(value.opex),
            savingsRatePct: value.revenue > 0 ? pct(value.net / value.revenue) : null,
            yearEndLiquid: won(value.last.liquid),
            yearEndSavingsInvest: won(value.last.savings + value.last.invest),
            yearEndDebt: won(value.last.debt),
            yearEndFinancialNetWorth: won(value.last.financialNetWorth),
          })),
        };
      });
    }
  }

  return { ...core, ...detail };
}
