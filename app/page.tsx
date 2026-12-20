import Link from "next/link";
import { redirect } from "next/navigation";

import { AmountLineChart, RatioLineChart, type YearPoint } from "@/components/dashboard/yearly-charts";
import { EmptyState, PageHeader, StatusBadge } from "@/components/ui/finance-ui";
import { getOrCreateAppUser } from "@/lib/auth/app-user";
import type { KpiCode } from "@/lib/finance/plan/simulate";
import { buildFinanceReport, loadYearPnl } from "@/lib/finance/report/build-report";
import { supabaseAdmin } from "@/lib/supabase/admin";

/*
 * 대시보드: 연간 단위로 보는 생활(수입·지출) P&L과 투자 현황
 *  - 생활: 재무 시뮬레이션과 같은 P&L 구성(매출 · 고정비 · 변동비 · 순이익)을 월별 선그래프로
 *  - 투자: 뱅크샐러드 재무현황의 투자·저축성 자산 (업비트·신한투자증권 연동 후 종목별 수익률 추가)
 */

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function manwon(value: number) {
  return `${Math.round(value / 10000).toLocaleString("ko-KR")}만원`;
}

function pct(value: number | null, digits = 1) {
  return value === null ? "-" : `${(value * 100).toFixed(digits)}%`;
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "warn" }) {
  return (
    <div className="finance-panel rounded-xl p-4">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-2 text-xl font-semibold tabular-nums text-gray-950">{value}</p>
      {sub && (
        <p className={`mt-1 text-xs ${tone === "good" ? "font-semibold text-emerald-700" : tone === "warn" ? "font-semibold text-amber-700" : "text-gray-500"}`}>
          {tone === "good" ? "✓ " : tone === "warn" ? "! " : ""}
          {sub}
        </p>
      )}
    </div>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await getOrCreateAppUser();
  if (!user) redirect("/login");

  const params = await searchParams;
  const report = await buildFinanceReport(supabaseAdmin, user.id);
  const currentYear = Number(report.currentMonth.slice(0, 4));
  const requested = Number(Array.isArray(params.year) ? params.year[0] : params.year);
  const year = Number.isInteger(requested) && requested >= 2000 && requested <= currentYear ? requested : currentYear;
  const { pnl, years } = await loadYearPnl(supabaseAdmin, user.id, year);

  const targetOf = (code: KpiCode) => report.targets.find((row) => row.code === code)?.value ?? 0;
  const savingGoal = targetOf("MONTHLY_SAVING");
  const rateGoal = targetOf("SAVINGS_RATE");
  const fixedGoal = targetOf("FIXED_COST_RATIO");
  const variableGoal = targetOf("VARIABLE_COST_RATIO");

  // 선그래프: 아직 오지 않은 달·데이터 없는 달은 null (선이 0으로 떨어지지 않게)
  const points: YearPoint[] = pnl.map((row) => {
    const empty = row.month > report.currentMonth || (row.revenue === 0 && row.opexNet === 0 && row.saved === 0);
    const variable = row.opexVariable - row.opexRecovery;
    return {
      month: row.month,
      revenue: empty ? null : row.revenue,
      opexFixed: empty ? null : row.opexFixed,
      opexVariable: empty ? null : variable,
      netIncome: empty ? null : row.netIncome,
      saved: empty ? null : row.saved,
      savingsRate: empty || row.revenue <= 0 ? null : row.netIncome / row.revenue,
      fixedRatio: empty || row.revenue <= 0 ? null : row.opexFixed / row.revenue,
      variableRatio: empty || row.revenue <= 0 ? null : variable / row.revenue,
    };
  });

  // 연간 합계: 마감된 달만 (진행 중인 이번 달 제외)
  const closed = pnl.filter((row) => row.month < report.currentMonth && (row.revenue > 0 || row.opexNet > 0));
  const sum = (pick: (row: (typeof pnl)[number]) => number) => closed.reduce((acc, row) => acc + pick(row), 0);
  const yearRevenue = sum((row) => row.revenue);
  const yearFixed = sum((row) => row.opexFixed);
  const yearVariable = sum((row) => row.opexVariable - row.opexRecovery);
  const yearNet = sum((row) => row.netIncome);
  const yearSaved = pnl.reduce((acc, row) => acc + row.saved, 0);
  const yearRate = yearRevenue > 0 ? yearNet / yearRevenue : null;
  const avgNet = closed.length ? yearNet / closed.length : 0;
  const provisional = closed.filter((row) => row.status === "PROVISIONAL").length;

  const savingsGroup = report.assetGroups.find((group) => group.label === "저축성");
  const investGroup = report.assetGroups.find((group) => group.label === "투자성");
  const inv = report.investmentSummary;

  return (
    <main className="finance-page">
      <div className="finance-container space-y-6">
        <PageHeader
          eyebrow="대시보드"
          title={`${year}년 한눈에 보기`}
          description="생활(수입·지출)과 투자를 나눠 연간 흐름을 봅니다. 월별 상세와 목표 대비 진단은 리포트에서 확인하세요."
          actions={
            <div className="flex flex-wrap gap-2">
              {years.map((option) => (
                <Link
                  key={option}
                  href={`/?year=${option}`}
                  className={option === year ? "finance-primary" : "finance-secondary"}
                  aria-current={option === year ? "page" : undefined}
                >
                  {option}년
                </Link>
              ))}
            </div>
          }
        />

        {/* 생활: 수입·지출 */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="finance-section-title">
              생활 · 수입과 지출
              {provisional > 0 ? (
                <span className="ml-2 align-middle">
                  <Link href="/finance/review">
                    <StatusBadge tone="warning">! 잠정 {provisional}개월 · 거래 검토 필요</StatusBadge>
                  </Link>
                </span>
              ) : (
                closed.length > 0 && (
                  <span className="ml-2 align-middle">
                    <StatusBadge tone="success">✓ 확정</StatusBadge>
                  </span>
                )
              )}
            </h2>
            <Link href="/report" className="text-sm font-medium text-gray-700 underline">
              월간 리포트
            </Link>
          </div>

          {closed.length === 0 ? (
            <div className="finance-panel rounded-xl">
              <EmptyState title={`${year}년 마감된 달이 없어요`} description="뱅크샐러드 데이터가 쌓이면 연간 흐름이 표시됩니다." />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
              <Tile label={`연 매출 (${closed.length}개월)`} value={manwon(yearRevenue)} sub={`월평균 ${manwon(yearRevenue / closed.length)}`} />
              <Tile
                label="연 고정비"
                value={manwon(yearFixed)}
                sub={`매출 대비 ${pct(yearRevenue > 0 ? yearFixed / yearRevenue : null)} · 목표 ${pct(fixedGoal, 0)}`}
                tone={yearRevenue > 0 && yearFixed / yearRevenue <= fixedGoal ? "good" : "warn"}
              />
              <Tile
                label="연 변동비(순)"
                value={manwon(yearVariable)}
                sub={`매출 대비 ${pct(yearRevenue > 0 ? yearVariable / yearRevenue : null)} · 목표 ${pct(variableGoal, 0)}`}
                tone={yearRevenue > 0 && yearVariable / yearRevenue <= variableGoal ? "good" : "warn"}
              />
              <Tile
                label="연 순이익 (저축 여력)"
                value={manwon(yearNet)}
                sub={`저축률 ${pct(yearRate)} · 목표 ${pct(rateGoal, 0)}`}
                tone={yearRate !== null && yearRate >= rateGoal ? "good" : "warn"}
              />
              <Tile
                label="연 실제 적립 (적금·청약)"
                value={manwon(yearSaved)}
                sub={`월평균 여력 ${manwon(avgNet)} · 목표 월 ${manwon(savingGoal)}`}
                tone={avgNet >= savingGoal ? "good" : "warn"}
              />
            </div>
          )}

          <div className="finance-panel rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-900">월별 P&L 흐름</h3>
            <p className="mt-1 text-xs text-gray-500">
              매출 · 고정비 · 변동비(환불 등 차감) · 순이익(저축 여력) · 실제 적립. 점선은 월 저축 목표입니다.
            </p>
            <div className="mt-3">
              <AmountLineChart data={points} savingGoal={savingGoal} />
            </div>
          </div>

          <div className="finance-panel rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-900">핵심 비율 추이</h3>
            <p className="mt-1 text-xs text-gray-500">저축률 · 고정비율 · 변동비율 (매출 대비). 같은 색 점선이 각 목표입니다.</p>
            <div className="mt-3">
              <RatioLineChart data={points} targets={{ savings: rateGoal, fixed: fixedGoal, variable: variableGoal }} />
            </div>
          </div>

          {/* 표 보기 */}
          <div className="finance-panel overflow-x-auto rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-900">표로 보기</h3>
            <table className="mt-3 min-w-full text-right text-sm tabular-nums">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200">
                  <th className="sticky left-0 bg-white py-2 pr-4 text-left font-medium">항목</th>
                  {pnl.map((row) => (
                    <th key={row.month} className="px-2 py-2 font-medium">
                      {Number(row.month.slice(5))}월
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-gray-700">
                {[
                  { label: "매출", pick: (p: YearPoint) => p.revenue, ratio: false },
                  { label: "고정비", pick: (p: YearPoint) => p.opexFixed, ratio: false },
                  { label: "변동비(순)", pick: (p: YearPoint) => p.opexVariable, ratio: false },
                  { label: "순이익", pick: (p: YearPoint) => p.netIncome, ratio: false },
                  { label: "실제 적립", pick: (p: YearPoint) => p.saved, ratio: false },
                  { label: "저축률", pick: (p: YearPoint) => p.savingsRate, ratio: true },
                  { label: "고정비율", pick: (p: YearPoint) => p.fixedRatio, ratio: true },
                  { label: "변동비율", pick: (p: YearPoint) => p.variableRatio, ratio: true },
                ].map((line) => (
                  <tr key={line.label} className="border-b border-gray-100">
                    <td className="sticky left-0 whitespace-nowrap bg-white py-2 pr-4 text-left">{line.label}</td>
                    {points.map((point) => {
                      const value = line.pick(point);
                      return (
                        <td key={point.month} className="whitespace-nowrap px-2 py-2">
                          {value === null ? "-" : line.ratio ? pct(value, 0) : Math.round(value / 10000).toLocaleString("ko-KR")}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-gray-500">금액 단위: 만원 · 이번 달은 진행 중이라 숫자가 바뀔 수 있습니다.</p>
          </div>
        </section>

        {/* 투자 */}
        <section className="space-y-4">
          <h2 className="finance-section-title">
            투자 · 저축 자산 <span className="ml-1 text-xs font-normal text-gray-500">{report.snapshot?.asOfDate} 뱅크샐러드 재무현황 기준</span>
          </h2>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="투자 원금" value={won(inv.principal)} />
            <Tile label="투자 평가금" value={won(inv.valuation)} />
            <Tile
              label="투자 수익률"
              value={inv.returnRate === null ? "-" : `${inv.returnRate >= 0 ? "+" : ""}${inv.returnRate.toFixed(2)}%`}
              sub={inv.principal > 0 ? `평가손익 ${won(inv.valuation - inv.principal)}` : "보유 투자 없음"}
              tone={inv.returnRate === null ? undefined : inv.returnRate >= 0 ? "good" : "warn"}
            />
            <Tile label="저축성 자산 (적금·청약 등)" value={won(savingsGroup?.amount ?? 0)} sub={`올해 적립 ${won(yearSaved)}`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="finance-panel rounded-xl p-6">
              <h3 className="text-sm font-semibold text-gray-900">투자 종목</h3>
              {report.investments.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">
                  현재 뱅크샐러드에 잡힌 투자 상품이 없습니다{investGroup?.amount ? ` (투자성 자산 ${won(investGroup.amount)})` : ""}. 업비트·신한투자증권
                  API를 연동하면 종목별 보유 수량·평균 매수가·수익률과 실현손익이 여기에 표시됩니다.
                </p>
              ) : (
                <table className="mt-3 min-w-full text-right text-sm tabular-nums">
                  <thead className="text-xs text-gray-500">
                    <tr className="border-b border-gray-200">
                      <th className="py-2 pr-3 text-left font-medium">종목</th>
                      <th className="py-2 pr-3 font-medium">원금</th>
                      <th className="py-2 pr-3 font-medium">평가금</th>
                      <th className="py-2 font-medium">수익률</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.investments.map((row) => (
                      <tr key={`${row.institution}-${row.productName}`} className="border-b border-gray-100">
                        <td className="py-2 pr-3 text-left">
                          {row.productName}
                          {row.institution && <span className="ml-1 text-xs text-gray-400">{row.institution}</span>}
                        </td>
                        <td className="py-2 pr-3">{won(row.principal)}</td>
                        <td className="py-2 pr-3">{won(row.valuation)}</td>
                        <td className={`py-2 font-semibold ${row.returnRate !== null && row.returnRate < 0 ? "text-red-600" : "text-gray-950"}`}>
                          {row.returnRate === null ? "-" : `${row.returnRate.toFixed(2)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="finance-panel rounded-xl p-6">
              <h3 className="text-sm font-semibold text-gray-900">저축 상품</h3>
              {!savingsGroup || savingsGroup.items.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">저축성 자산이 없습니다.</p>
              ) : (
                <ul className="mt-3 divide-y divide-gray-100 text-sm">
                  {savingsGroup.items.map((item) => (
                    <li key={item.name} className="flex items-center justify-between py-2">
                      <span className="text-gray-700">{item.name}</span>
                      <span className="font-semibold tabular-nums text-gray-950">{won(item.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
