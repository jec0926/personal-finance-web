"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CostBreakdownPanel, type CostBreakdownData } from "@/components/plan/cost-breakdown-panel";
import { IncomeBreakdownPanel, type IncomeBreakdownData } from "@/components/plan/income-breakdown-panel";
import { ProjectionChart, SCENARIO_COLORS } from "@/components/plan/projection-chart";
import { EmptyState, PageHeader, StatusBadge } from "@/components/ui/finance-ui";
import { setChatView } from "@/lib/ai/chat-view";
import {
  addMonths,
  type Baseline,
  DEFAULT_PARAMS,
  isPromotionYear,
  formatKpi,
  KPI_META,
  KPI_ORDER,
  type KpiCode,
  type KpiTarget,
  type Obligation,
  reachMonth,
  type ScenarioParams,
  simulate,
} from "@/lib/finance/plan/simulate";

const HORIZON_MONTHS = 60;

type SavedObligation = Obligation & { id: string; counterparty: string | null; isActive?: boolean };

type Candidate = {
  counterparty: string;
  paymentMethod: string | null;
  monthlyAmount: number;
  firstMonth: string;
  lastMonth: string;
  paidMonths: number;
  ongoing: boolean;
};

type Scenario = { name: string; params: ScenarioParams };

type ApiData = {
  currentMonth: string;
  asOfDate: string | null;
  kpiStatus: "PROVISIONAL" | "FINAL";
  windowReviewCount: number;
  baseline: Baseline | null;
  current: Record<KpiCode, number | null>;
  targets: KpiTarget[];
  costBreakdown: CostBreakdownData;
  incomeBreakdown: IncomeBreakdownData;
  avgNonOpNet: number;
  obligations: SavedObligation[];
  scenarios: Scenario[];
  installmentCandidates: Candidate[];
};

const PARAM_FIELDS: { key: keyof ScenarioParams; label: string; unit: string; step: number }[] = [
  { key: "salaryGrowthPct", label: "연봉 인상률", unit: "%/년", step: 0.5 },
  { key: "livingCostChangePct", label: "생활비(변동비) 조정", unit: "%", step: 1 },
  { key: "inflationPct", label: "물가상승률", unit: "%/년", step: 0.5 },
  { key: "extraIncomeMonthly", label: "추가 월수입(멘토링·부업)", unit: "원", step: 10000 },
  { key: "bonusAnnual", label: "연간 성과급·상여", unit: "원", step: 100000 },
  { key: "bonusMonth", label: "성과급 지급 월", unit: "월", step: 1 },
  { key: "promotionStartYear", label: "첫 승진 연도(0=없음)", unit: "년", step: 1 },
  { key: "promotionIntervalYears", label: "승진 주기", unit: "년", step: 1 },
  { key: "promotionRaisePct", label: "승진 시 추가 인상", unit: "%", step: 1 },
  { key: "allocSavingsPct", label: "여유자금 → 저축", unit: "%", step: 5 },
  { key: "allocInvestPct", label: "여유자금 → 투자", unit: "%", step: 5 },
  { key: "allocPrepayPct", label: "여유자금 → 대출 조기상환", unit: "%", step: 5 },
  { key: "savingsReturnPct", label: "저축 이자율", unit: "%/년", step: 0.5 },
  { key: "investReturnPct", label: "투자 기대수익률", unit: "%/년", step: 0.5 },
  { key: "movableDepreciationPct", label: "차량 감가율", unit: "%/년", step: 1 },
];

const KIND_LABEL: Record<Obligation["kind"], string> = {
  INSTALLMENT: "할부",
  SUBSCRIPTION: "정기 결제",
  OTHER: "기타",
};

/* 목표값 입력 단위: 비율은 %, 금액은 만원, 개월은 그대로 */
function toInput(code: KpiCode, value: number) {
  const unit = KPI_META[code].unit;
  if (unit === "ratio") return Math.round(value * 1000) / 10;
  if (unit === "won") return Math.round(value / 10000);
  return value;
}

function fromInput(code: KpiCode, value: number) {
  const unit = KPI_META[code].unit;
  if (unit === "ratio") return value / 100;
  if (unit === "won") return value * 10000;
  return value;
}

function inputUnit(code: KpiCode) {
  const unit = KPI_META[code].unit;
  return unit === "ratio" ? "%" : unit === "won" ? "만원" : "개월";
}

function monthLabel(month: string | null) {
  return month ? `${month.slice(0, 4)}년 ${Number(month.slice(5))}월` : "-";
}

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function remainingMonths(obligation: Obligation, from: string) {
  if (!obligation.endMonth) return null;
  const [ey, em] = obligation.endMonth.split("-").map(Number);
  const [fy, fm] = from.split("-").map(Number);
  return Math.max(0, (ey - fy) * 12 + (em - fm) + 1);
}

export default function SimulationPage() {
  const [data, setData] = useState<ApiData | null>(null);
  const [targets, setTargets] = useState<KpiTarget[]>([]);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);

  // 챗봇이 저장 전 편집값까지 기준으로 답하도록 지금 시나리오를 넘긴다
  useEffect(() => {
    setChatView({ scenarios: scenarios.map((row) => ({ name: row.name, params: { ...row.params } })) });
    return () => setChatView({});
  }, [scenarios]);
  const [chartKpi, setChartKpi] = useState<KpiCode>("SAVINGS_RATE");
  const [summaryScenario, setSummaryScenario] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [candidateMonths, setCandidateMonths] = useState<Record<string, string>>({});
  const [newObligation, setNewObligation] = useState({
    name: "",
    kind: "INSTALLMENT" as Obligation["kind"],
    monthlyAmount: "",
    startMonth: "",
    endMonth: "",
  });

  const load = useCallback(
    () =>
      fetch("/api/plan/simulation", { cache: "no-store" })
        .then((response) => response.json())
        .then((json) => {
          if (!json.success) throw new Error(json.error ?? "불러오지 못했습니다.");
          setData(json);
          setTargets(json.targets);
          setScenarios(json.scenarios.map((row: Scenario) => ({ name: row.name, params: row.params })));
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : "오류가 발생했습니다.")),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  const obligations = useMemo(
    () => (data?.obligations ?? []).filter((row) => row.isActive !== false),
    [data]
  );

  const results = useMemo(() => {
    if (!data?.baseline) return [];
    return scenarios.map((scenario) => simulate(data.baseline!, obligations, scenario.params, targets, HORIZON_MONTHS));
  }, [data, obligations, scenarios, targets]);

  const chartData = useMemo(() => {
    if (!results.length) return [];
    return results[0].map((row, index) => {
      const point: Record<string, number | string | null> = { month: row.month };
      results.forEach((rows, scenarioIndex) => {
        point[`s${scenarioIndex}`] = rows[index].kpi[chartKpi];
      });
      return point;
    });
  }, [results, chartKpi]);

  async function saveTargetsAndScenarios() {
    if (!data) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/plan/simulation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentMonth: data.currentMonth,
          targets: targets.map((row) => ({ code: row.code, value: row.value, targetDate: row.targetDate })),
          scenarios,
        }),
      });
      const json = await response.json();
      if (!json.success) throw new Error(json.error ?? "저장하지 못했습니다.");
      setMessage("목표 KPI와 시나리오를 저장했습니다. 리포트의 기준치도 이 값으로 바뀝니다.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  }

  async function createObligation(body: Record<string, unknown>) {
    setError(null);
    const response = await fetch("/api/plan/obligations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    if (!json.success) {
      setError(json.error ?? "등록하지 못했습니다.");
      return false;
    }
    await load();
    return true;
  }

  async function deleteObligation(id: string) {
    const response = await fetch(`/api/plan/obligations?id=${id}`, { method: "DELETE" });
    const json = await response.json();
    if (!json.success) setError(json.error ?? "삭제하지 못했습니다.");
    await load();
  }

  async function registerCandidate(candidate: Candidate) {
    const key = `${candidate.counterparty}|${candidate.monthlyAmount}`;
    const total = Number(candidateMonths[key]);
    if (!Number.isInteger(total) || total < candidate.paidMonths) {
      setError(`총 할부 개월 수는 이미 낸 ${candidate.paidMonths}개월 이상이어야 합니다.`);
      return;
    }
    await createObligation({
      name: candidate.counterparty,
      kind: "INSTALLMENT",
      monthlyAmount: candidate.monthlyAmount,
      startMonth: candidate.firstMonth,
      endMonth: addMonths(candidate.firstMonth, total - 1),
      counterparty: candidate.counterparty,
    });
  }

  async function submitNewObligation() {
    const ok = await createObligation({
      ...newObligation,
      monthlyAmount: Number(newObligation.monthlyAmount),
      endMonth: newObligation.endMonth || null,
    });
    if (ok) setNewObligation({ name: "", kind: "INSTALLMENT", monthlyAmount: "", startMonth: "", endMonth: "" });
  }

  function updateTarget(code: KpiCode, patch: Partial<KpiTarget>) {
    setTargets((rows) => rows.map((row) => (row.code === code ? { ...row, ...patch } : row)));
  }

  function updateParam(index: number, key: keyof ScenarioParams, value: number) {
    setScenarios((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, params: { ...row.params, [key]: value } } : row))
    );
  }

  if (error && !data) {
    return (
      <main className="finance-page">
        <div className="finance-container">
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="finance-page">
        <div className="finance-container text-sm text-gray-500">불러오는 중...</div>
      </main>
    );
  }

  if (!data.baseline) {
    return (
      <main className="finance-page">
        <div className="finance-container">
          <PageHeader eyebrow="재무계획" title="재무 시뮬레이션" />
          <div className="finance-panel mt-6 rounded-xl">
            <EmptyState title="뱅크샐러드 데이터가 먼저 필요해요" description="재무현황 스냅샷이 있어야 시뮬레이션을 시작할 수 있습니다." />
          </div>
        </div>
      </main>
    );
  }

  const baseline = data.baseline;
  const chartTarget = targets.find((row) => row.code === chartKpi) ?? null;
  // 연도별 합계(흐름)와 연말 잔액(저량)
  const summaryRows = Object.values(
    (results[summaryScenario] ?? []).reduce<Record<string, {
      year: string; months: number; revenue: number; salary: number; otherRevenue: number; financialIncome: number;
      opex: number; obligations: number; liquid: number; savingsInvest: number; debt: number; financialNetWorth: number;
    }>>((acc, row) => {
      const year = row.month.slice(0, 4);
      const entry = (acc[year] ??= {
        year, months: 0, revenue: 0, salary: 0, otherRevenue: 0, financialIncome: 0,
        opex: 0, obligations: 0, liquid: 0, savingsInvest: 0, debt: 0, financialNetWorth: 0,
      });
      entry.months += 1;
      entry.revenue += row.revenue;
      entry.salary += row.salary;
      entry.otherRevenue += row.otherRevenue;
      entry.financialIncome += row.financialIncome;
      entry.opex += row.opex;
      entry.obligations += row.obligations;
      entry.liquid = row.liquid;
      entry.savingsInvest = row.savings + row.invest;
      entry.debt = row.debt;
      entry.financialNetWorth = row.financialNetWorth;
      return acc;
    }, {})
  );
  const formatChart = (value: number) => formatKpi(chartKpi, value);

  return (
    <main className="finance-page">
      <div className="finance-container space-y-6">
        <PageHeader
          eyebrow="재무계획"
          title="재무 시뮬레이션"
          description={`${data.asOfDate} 재무현황과 ${baseline.windowMonths.map((month) => `${Number(month.slice(5))}월`).join("·")} 평균을 출발점으로 ${HORIZON_MONTHS}개월을 계산합니다. 할부는 끝나는 달 다음부터 비용에서 빠집니다.`}
          actions={
            <>
              {data.kpiStatus === "PROVISIONAL" ? (
                <Link href="/finance/review">
                  <StatusBadge tone="warning">! 잠정 · 기준 기간 검토 필요 {data.windowReviewCount}건</StatusBadge>
                </Link>
              ) : (
                <StatusBadge tone="success">✓ 확정 데이터 기준</StatusBadge>
              )}
              <button type="button" onClick={saveTargetsAndScenarios} disabled={saving} className="finance-primary">
                {saving ? "저장 중..." : "목표·시나리오 저장"}
              </button>
            </>
          }
        />

        {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {message && <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">{message}</div>}

        {/* 출발점 */}
        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "월 매출(근로소득)", value: baseline.revenue },
            { label: "월 고정비", value: baseline.opexFixed },
            { label: "월 변동비(순)", value: baseline.opexVariable },
            { label: "월 대출 상환", value: baseline.debtService },
            { label: "유동자산", value: baseline.liquid },
            { label: "대출 잔액", value: baseline.debt },
          ].map((item) => (
            <div key={item.label} className="finance-panel rounded-xl p-3">
              <p className="text-xs text-gray-500">{item.label}</p>
              <p className="mt-1 text-base font-semibold tabular-nums text-gray-950">{won(item.value)}</p>
            </div>
          ))}
        </section>

        {/* 수입 구성: 급여 외 성과급·금융소득·멘토링 등 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">수입 구성</h2>
          <p className="mt-1 mb-4 text-xs text-gray-500">
            급여 외에 성과급·금융소득·멘토링 같은 수입이 얼마나 자주 들어왔는지 보여줍니다. 행을 누르면 입금처가 펼쳐집니다.
          </p>
          <IncomeBreakdownPanel income={data.incomeBreakdown} />
        </section>

        {/* 고정비·변동비 세부 구성 + 목표 → 금액 한도 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">비용 구성과 목표 한도</h2>
          <p className="mt-1 mb-4 text-xs text-gray-500">
            위 고정비·변동비가 어떤 항목으로 이뤄졌는지 {baseline.windowMonths.map((month) => `${Number(month.slice(5))}월`).join("·")} 실적으로 보여줍니다.
            아래 목표값을 바꾸면 한도 금액도 함께 바뀝니다.
          </p>
          <CostBreakdownPanel
            breakdown={data.costBreakdown}
            revenue={baseline.revenue}
            avgNonOpNet={data.avgNonOpNet}
            targets={targets}
            obligations={obligations}
          />
        </section>

        {/* 목표 KPI × 시나리오 도달 시점 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">목표 KPI와 도달 시점</h2>
          <p className="mt-1 text-xs text-gray-500">
            목표 시점을 정하면 그때까지 도달하는지 표시합니다. 저장하면 리포트의 기준치로도 쓰입니다.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200 text-left">
                  <th className="py-2 pr-3 font-medium">KPI</th>
                  <th className="py-2 pr-3 text-right font-medium">현재</th>
                  <th className="py-2 pr-3 font-medium">목표</th>
                  <th className="py-2 pr-3 font-medium">목표 시점</th>
                  {scenarios.map((scenario, index) => (
                    <th key={index} className="py-2 pr-3 font-medium">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: SCENARIO_COLORS[index] }} />
                      {scenario.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {KPI_ORDER.map((code) => {
                  const target = targets.find((row) => row.code === code)!;
                  const current = data.current[code];
                  return (
                    <tr key={code} className="border-b border-gray-100 align-middle">
                      <td className="py-2 pr-3">
                        <p className="font-medium text-gray-900">{KPI_META[code].label}</p>
                        <p className="text-xs text-gray-500">{KPI_META[code].help}</p>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatKpi(code, current)}</td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-gray-500">{KPI_META[code].comparison === "GTE" ? "≥" : "≤"}</span>
                          <input
                            type="number"
                            className="finance-control w-24 text-right"
                            value={toInput(code, target.value)}
                            step={KPI_META[code].unit === "won" ? 100 : 0.5}
                            onChange={(event) => updateTarget(code, { value: fromInput(code, Number(event.target.value)) })}
                          />
                          <span className="text-xs text-gray-500">{inputUnit(code)}</span>
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        <input
                          type="month"
                          className="finance-control w-36"
                          value={target.targetDate ?? ""}
                          onChange={(event) => updateTarget(code, { targetDate: event.target.value || null })}
                        />
                      </td>
                      {results.map((rows, index) => {
                        const reached = reachMonth(rows, target);
                        const late = reached && target.targetDate && reached > target.targetDate;
                        const missed = !reached;
                        return (
                          <td key={index} className="py-2 pr-3 text-sm">
                            {missed ? (
                              <span className="font-medium text-red-600">✕ {HORIZON_MONTHS / 12}년 내 미도달</span>
                            ) : rows[0].month === reached ? (
                              <span className="font-medium text-emerald-700">✓ 이미 달성</span>
                            ) : (
                              <span className={late ? "font-medium text-amber-700" : "text-gray-800"}>
                                {late ? "! " : ""}
                                {monthLabel(reached)}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 추이 차트 */}
        <section className="finance-panel rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="finance-section-title">시나리오별 추이</h2>
            <select className="finance-control" value={chartKpi} onChange={(event) => setChartKpi(event.target.value as KpiCode)}>
              {KPI_ORDER.map((code) => (
                <option key={code} value={code}>
                  {KPI_META[code].label}
                </option>
              ))}
            </select>
          </div>
          <div className="mt-4">
            <ProjectionChart
              data={chartData}
              series={scenarios.map((scenario, index) => ({ key: `s${index}`, name: scenario.name }))}
              target={chartTarget?.value ?? null}
              format={formatChart}
            />
          </div>
        </section>

        {/* 시나리오 가정 */}
        <section className="finance-panel rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="finance-section-title">시나리오 가정</h2>
              <p className="mt-1 text-xs text-gray-500">
                남는 돈은 먼저 비상금 목표({targets.find((row) => row.code === "EMERGENCY_FUND_MONTHS")?.value}개월분)까지 입출금 통장에 쌓이고, 넘치는 금액이 아래 비율대로 나뉩니다. 비율 합이 100%보다 작으면 나머지는 입출금 통장에 남습니다.
              </p>
            </div>
            {scenarios.length < 3 && (
              <button
                type="button"
                className="finance-secondary"
                onClick={() => setScenarios((rows) => [...rows, { name: `시나리오 ${rows.length + 1}`, params: DEFAULT_PARAMS }])}
              >
                시나리오 추가
              </button>
            )}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {scenarios.map((scenario, index) => (
              <div key={index} className="rounded-lg border border-gray-200 p-4" style={{ borderTop: `3px solid ${SCENARIO_COLORS[index]}` }}>
                <div className="flex items-center gap-2">
                  <input
                    className="finance-control flex-1 font-medium"
                    value={scenario.name}
                    maxLength={40}
                    onChange={(event) =>
                      setScenarios((rows) => rows.map((row, rowIndex) => (rowIndex === index ? { ...row, name: event.target.value } : row)))
                    }
                  />
                  {scenarios.length > 1 && (
                    <button
                      type="button"
                      className="text-xs text-gray-500 underline"
                      onClick={() => setScenarios((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
                    >
                      삭제
                    </button>
                  )}
                </div>
                <div className="mt-3 space-y-2">
                  {PARAM_FIELDS.map((field) => (
                    <label key={field.key} className="flex items-center justify-between gap-2 text-sm">
                      <span className="text-gray-600">{field.label}</span>
                      <span className="flex items-center gap-1">
                        <input
                          type="number"
                          step={field.step}
                          className="finance-control w-28 text-right"
                          value={scenario.params[field.key]}
                          onChange={(event) => updateParam(index, field.key, Number(event.target.value))}
                        />
                        <span className="w-10 text-xs text-gray-500">{field.unit}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 할부·정기 지출 일정 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">할부·정기 지출 일정</h2>
          <p className="mt-1 text-xs text-gray-500">
            등록한 일정은 끝나는 달까지만 비용에 들어갑니다. 최근 평균에 이미 들어 있던 금액은 빼고 일정대로 다시 더해 이중으로 계산하지 않습니다.
          </p>

          {obligations.length > 0 && (
            <table className="mt-4 min-w-full text-sm">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200 text-left">
                  <th className="py-2 font-medium">이름</th>
                  <th className="py-2 font-medium">구분</th>
                  <th className="py-2 text-right font-medium">월 금액</th>
                  <th className="py-2 font-medium">기간</th>
                  <th className="py-2 text-right font-medium">남은 개월</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {data.obligations.map((row) => {
                  const remaining = remainingMonths(row, data.currentMonth);
                  return (
                    <tr key={row.id} className="border-b border-gray-100">
                      <td className="py-2 text-gray-800">{row.name}</td>
                      <td className="py-2 text-gray-600">{KIND_LABEL[row.kind]}</td>
                      <td className="py-2 text-right tabular-nums">{won(row.monthlyAmount)}</td>
                      <td className="py-2 tabular-nums text-gray-600">
                        {row.startMonth} ~ {row.endMonth ?? "계속"}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {remaining === null ? "-" : remaining === 0 ? "종료" : `${remaining}개월`}
                      </td>
                      <td className="py-2 text-right">
                        <button type="button" className="text-xs text-gray-500 underline" onClick={() => deleteObligation(row.id)}>
                          삭제
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {data.installmentCandidates.length > 0 && (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-gray-900">거래내역에서 찾은 할부 후보</h3>
              <p className="mt-1 text-xs text-gray-500">같은 카드·가맹점·금액이 연속된 달에 찍힌 건입니다. 총 할부 개월 수를 넣고 등록하면 끝나는 달이 계산됩니다.</p>
              <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200">
                {data.installmentCandidates.map((candidate) => {
                  const key = `${candidate.counterparty}|${candidate.monthlyAmount}`;
                  return (
                    <li key={key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium text-gray-900">
                          {candidate.counterparty}
                          {candidate.ongoing ? (
                            <span className="ml-2"><StatusBadge tone="info">진행 중</StatusBadge></span>
                          ) : (
                            <span className="ml-2"><StatusBadge>끝난 것으로 보임</StatusBadge></span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-500">
                          월 {won(candidate.monthlyAmount)} · {candidate.firstMonth}부터 {candidate.paidMonths}개월 결제 · {candidate.paymentMethod}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={candidate.paidMonths}
                          placeholder="총 개월"
                          className="finance-control w-24 text-right"
                          value={candidateMonths[key] ?? ""}
                          onChange={(event) => setCandidateMonths((rows) => ({ ...rows, [key]: event.target.value }))}
                        />
                        <button type="button" className="finance-secondary" onClick={() => registerCandidate(candidate)}>
                          할부로 등록
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="mt-5 grid gap-2 md:grid-cols-[1.5fr_1fr_1fr_1fr_1fr_auto]">
            <input
              className="finance-control"
              placeholder="이름 (예: 노트북 할부)"
              value={newObligation.name}
              onChange={(event) => setNewObligation((row) => ({ ...row, name: event.target.value }))}
            />
            <select
              className="finance-control"
              value={newObligation.kind}
              onChange={(event) => setNewObligation((row) => ({ ...row, kind: event.target.value as Obligation["kind"] }))}
            >
              {Object.entries(KIND_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <input
              type="number"
              className="finance-control"
              placeholder="월 금액(원)"
              value={newObligation.monthlyAmount}
              onChange={(event) => setNewObligation((row) => ({ ...row, monthlyAmount: event.target.value }))}
            />
            <input
              type="month"
              className="finance-control"
              aria-label="시작 월"
              value={newObligation.startMonth}
              onChange={(event) => setNewObligation((row) => ({ ...row, startMonth: event.target.value }))}
            />
            <input
              type="month"
              className="finance-control"
              aria-label="종료 월"
              value={newObligation.endMonth}
              onChange={(event) => setNewObligation((row) => ({ ...row, endMonth: event.target.value }))}
            />
            <button type="button" className="finance-primary" onClick={submitNewObligation}>
              직접 등록
            </button>
          </div>
        </section>

        {/* 연도별 요약 (차트의 표 보기) */}
        <section className="finance-panel rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="finance-section-title">연도별 요약 (수입·지출은 연간 합계, 잔액은 연말 기준)</h2>
            <select className="finance-control" value={summaryScenario} onChange={(event) => setSummaryScenario(Number(event.target.value))}>
              {scenarios.map((scenario, index) => (
                <option key={index} value={index}>{scenario.name}</option>
              ))}
            </select>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-right text-sm tabular-nums">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200">
                  <th className="py-2 pr-3 text-left font-medium">연도</th>
                  <th className="py-2 pr-3 font-medium">급여</th>
                  <th className="py-2 pr-3 font-medium">성과급·추가 매출</th>
                  <th className="py-2 pr-3 font-medium">금융소득</th>
                  <th className="py-2 pr-3 font-medium">생활비</th>
                  <th className="py-2 pr-3 font-medium">할부·정기</th>
                  <th className="py-2 pr-3 font-medium">저축률</th>
                  <th className="py-2 pr-3 font-medium">유동자산</th>
                  <th className="py-2 pr-3 font-medium">저축+투자</th>
                  <th className="py-2 pr-3 font-medium">대출 잔액</th>
                  <th className="py-2 font-medium">금융 순자산</th>
                </tr>
              </thead>
              <tbody>
                {summaryRows.map((row) => (
                  <tr key={row.year} className="border-b border-gray-100">
                    <td className="py-2 pr-3 text-left">
                      {row.year}
                      {row.months < 12 && <span className="ml-1 text-xs text-gray-400">({row.months}개월)</span>}
                      {scenarios[summaryScenario] && isPromotionYear(scenarios[summaryScenario].params, Number(row.year)) && (
                        <span className="ml-1 rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-700">승진</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{won(row.salary)}</td>
                    <td className="py-2 pr-3">{won(row.otherRevenue)}</td>
                    <td className="py-2 pr-3">{won(row.financialIncome)}</td>
                    <td className="py-2 pr-3">{won(row.opex)}</td>
                    <td className="py-2 pr-3">{won(row.obligations)}</td>
                    <td className="py-2 pr-3">{row.revenue > 0 ? `${(((row.revenue - row.opex) / row.revenue) * 100).toFixed(1)}%` : "-"}</td>
                    <td className="py-2 pr-3">{won(row.liquid)}</td>
                    <td className="py-2 pr-3">{won(row.savingsInvest)}</td>
                    <td className="py-2 pr-3">{won(row.debt)}</td>
                    <td className={`py-2 font-semibold ${row.financialNetWorth < 0 ? "text-red-600" : "text-gray-950"}`}>
                      {won(row.financialNetWorth)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-gray-500">
            가정에 따른 추정치입니다. 투자 수익률은 일정하다고 가정하므로 실제 결과는 달라질 수 있습니다.
          </p>
        </section>
      </div>
    </main>
  );
}
