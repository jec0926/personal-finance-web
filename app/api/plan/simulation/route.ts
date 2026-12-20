import { NextRequest, NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { buildCostBreakdown, buildIncomeBreakdown } from "@/lib/finance/plan/cost-breakdown";
import { findInstallmentCandidates } from "@/lib/finance/plan/installments";
import {
  addMonths,
  type Baseline,
  DEFAULT_PARAMS,
  KPI_META,
  type KpiCode,
  type Obligation,
  PRESET_SCENARIOS,
  type ScenarioParams,
} from "@/lib/finance/plan/simulate";
import { buildFinanceReport } from "@/lib/finance/report/build-report";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

function monthDate(month: string) {
  return `${month}-01`;
}

/*
 * GET: 시뮬레이션 출발점(최근 재무현황 + 최근 3개월 평균) · 목표 KPI · 할부 일정 · 시나리오 · 할부 후보
 */
export async function GET() {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  try {
    const report = await buildFinanceReport(supabaseAdmin, user.id);

    const [obligationResult, scenarioResult, candidates, costBreakdown, incomeBreakdown] = await Promise.all([
      supabaseAdmin
        .from("plan_obligations")
        .select("id, name, kind, monthly_amount, start_month, end_month, counterparty, is_active, note")
        .eq("user_id", user.id)
        .order("start_month"),
      supabaseAdmin
        .from("plan_scenarios")
        .select("id, name, sort_order, params")
        .eq("user_id", user.id)
        .order("sort_order"),
      findInstallmentCandidates(supabaseAdmin, user.id, report.currentMonth),
      buildCostBreakdown(supabaseAdmin, user.id, report.kpiWindow, report.currentMonth),
      buildIncomeBreakdown(supabaseAdmin, user.id, report.currentMonth),
    ]);

    if (obligationResult.error) throw new Error(obligationResult.error.message);
    if (scenarioResult.error) throw new Error(scenarioResult.error.message);

    const obligations = (obligationResult.data ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      kind: row.kind as Obligation["kind"],
      monthlyAmount: Number(row.monthly_amount),
      startMonth: String(row.start_month).slice(0, 7),
      endMonth: row.end_month ? String(row.end_month).slice(0, 7) : null,
      counterparty: row.counterparty as string | null,
      isActive: row.is_active as boolean,
    }));

    const registered = new Set(obligations.map((row) => `${row.counterparty}|${row.monthlyAmount}`));

    const baseline: Baseline | null = report.snapshot
      ? {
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
        }
      : null;

    const scenarios = scenarioResult.data?.length
      ? scenarioResult.data.map((row) => ({
          id: row.id as string,
          name: row.name as string,
          params: { ...DEFAULT_PARAMS, ...(row.params as Partial<ScenarioParams>) },
        }))
      : PRESET_SCENARIOS.map((preset) => ({ id: null, ...preset }));

    return NextResponse.json({
      success: true,
      currentMonth: report.currentMonth,
      asOfDate: report.snapshot?.asOfDate ?? null,
      kpiStatus: report.kpi.status,
      windowReviewCount: report.kpi.windowReviewCount,
      baseline,
      current: {
        SAVINGS_RATE: report.kpi.savingsRate,
        MONTHLY_SAVING: report.kpi.monthlySaving,
        FIXED_COST_RATIO: report.kpi.fixedCostRatio,
        VARIABLE_COST_RATIO: report.kpi.variableCostRatio,
        EMERGENCY_FUND_MONTHS: report.kpi.emergencyFundMonths,
        DEBT_TO_ASSET: report.kpi.debtToAsset,
        FINANCIAL_NET_WORTH: report.snapshot?.financialNetWorth ?? null,
        NET_WORTH: report.snapshot?.netWorth ?? null,
      },
      targets: report.targets,
      costBreakdown,
      incomeBreakdown,
      // 영업외 손익 월평균(순이익 − 영업이익): 저축률 목표를 지출 한도로 바꿀 때 사용
      avgNonOpNet: report.kpi.avgNetIncome - (report.kpi.avgRevenue - report.kpi.avgOpexNet),
      obligations,
      scenarios,
      installmentCandidates: candidates.filter(
        (candidate) => !registered.has(`${candidate.counterparty}|${candidate.monthlyAmount}`)
      ),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "시뮬레이션 데이터를 불러오지 못했습니다." },
      { status: 500 }
    );
  }
}

type TargetInput = { code: KpiCode; value: number; targetDate: string | null };
type ScenarioInput = { name: string; params: ScenarioParams };

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/*
 * PUT: 목표 KPI와 시나리오 저장
 *   targets   : 바뀐 목표만 새 행으로 쌓는다 (이번 달부터 적용, 이력 보존)
 *   scenarios : 사용자의 시나리오를 통째로 교체 (최대 3개)
 */
export async function PUT(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  const body = (await request.json()) as { targets?: TargetInput[]; scenarios?: ScenarioInput[]; currentMonth?: string };

  if (body.targets) {
    const effectiveMonth = body.currentMonth && MONTH_PATTERN.test(body.currentMonth) ? body.currentMonth : null;
    if (!effectiveMonth) {
      return NextResponse.json({ success: false, error: "기준 월이 올바르지 않습니다." }, { status: 400 });
    }

    const rows = [];
    for (const target of body.targets) {
      const meta = KPI_META[target.code];
      if (!meta || !Number.isFinite(target.value)) {
        return NextResponse.json({ success: false, error: "목표 KPI 값을 확인해주세요." }, { status: 400 });
      }
      if (target.targetDate && !MONTH_PATTERN.test(target.targetDate)) {
        return NextResponse.json({ success: false, error: "목표 시점 형식(YYYY-MM)을 확인해주세요." }, { status: 400 });
      }
      rows.push({
        user_id: user.id,
        kpi_code: target.code,
        comparison: meta.comparison,
        target_value: target.value,
        target_date: target.targetDate ? monthDate(target.targetDate) : null,
        effective_from: monthDate(effectiveMonth),
      });
    }

    const { error } = await supabaseAdmin
      .from("kpi_targets")
      .upsert(rows, { onConflict: "user_id,kpi_code,effective_from" });
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  if (body.scenarios) {
    if (body.scenarios.length > 3 || body.scenarios.some((row) => !row.name?.trim() || row.name.length > 40)) {
      return NextResponse.json({ success: false, error: "시나리오는 최대 3개, 이름은 40자 이내입니다." }, { status: 400 });
    }

    const params = body.scenarios.map((row) => {
      const merged: ScenarioParams = { ...DEFAULT_PARAMS };
      for (const key of Object.keys(DEFAULT_PARAMS) as (keyof ScenarioParams)[]) {
        const value = Number(row.params?.[key]);
        if (Number.isFinite(value)) merged[key] = value;
      }
      return merged;
    });

    const { error: deleteError } = await supabaseAdmin.from("plan_scenarios").delete().eq("user_id", user.id);
    if (deleteError) return NextResponse.json({ success: false, error: deleteError.message }, { status: 500 });

    const { error } = await supabaseAdmin.from("plan_scenarios").insert(
      body.scenarios.map((row, index) => ({
        user_id: user.id,
        name: row.name.trim(),
        sort_order: index,
        params: params[index],
      }))
    );
    if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
