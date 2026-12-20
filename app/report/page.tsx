import Link from "next/link";
import { redirect } from "next/navigation";

import { AiCommentPanel } from "@/components/report/ai-comment-panel";
import { PnlChart } from "@/components/report/pnl-chart";
import { EmptyState, MoneyValue, PageHeader, StatusBadge } from "@/components/ui/finance-ui";
import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { formatKpi, type KpiCode, KPI_META, KPI_ORDER, meetsTarget } from "@/lib/finance/plan/simulate";
import { getLatestComment, isAiConfigured } from "@/lib/finance/report/ai-comment";
import { buildFinanceReport, type PnlMonth, type Recommendation } from "@/lib/finance/report/build-report";
import { supabaseAdmin } from "@/lib/supabase/admin";

const MONTH_STATUS: Record<PnlMonth["status"], { label: string; className: string }> = {
  FINAL: { label: "✓ 확정", className: "text-emerald-700" },
  PROVISIONAL: { label: "! 잠정", className: "text-amber-700" },
  OPEN: { label: "진행 중", className: "text-gray-400" },
};

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}`;
}

function percent(value: number | null, digits = 1) {
  return value === null ? "-" : `${(value * 100).toFixed(digits)}%`;
}

function monthLabel(month: string) {
  return `${Number(month.slice(5))}월`;
}

const TONE_STYLE: Record<Recommendation["tone"], { badge: "warning" | "info" | "success"; label: string; border: string }> = {
  warning: { badge: "warning", label: "조치 필요", border: "border-l-amber-500" },
  info: { badge: "info", label: "검토", border: "border-l-blue-500" },
  success: { badge: "success", label: "양호", border: "border-l-emerald-500" },
};

function KpiTile({
  label,
  value,
  target,
  status,
}: {
  label: string;
  value: string;
  target: string;
  status: "good" | "warn" | "none";
}) {
  return (
    <div className="finance-panel rounded-xl p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-gray-500">{label}</p>
        {status === "good" && <StatusBadge tone="success">✓ 목표 달성</StatusBadge>}
        {status === "warn" && <StatusBadge tone="warning">! 목표 미달</StatusBadge>}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-[-0.03em] text-gray-950">{value}</p>
      <p className="mt-1 text-xs text-gray-500">{target}</p>
    </div>
  );
}

export default async function ReportPage() {
  const user = await getOrCreateAppUser();
  if (!user) redirect("/login");

  const report = await buildFinanceReport(supabaseAdmin, user.id);
  const { snapshot, kpi } = report;
  const aiComment = snapshot ? await getLatestComment(supabaseAdmin, user.id, report) : null;

  if (!snapshot) {
    return (
      <main className="finance-page">
        <div className="finance-container">
          <PageHeader eyebrow="리포트" title="자산·P&L 리포트" />
          <div className="finance-panel mt-6 rounded-xl">
            <EmptyState
              title="아직 뱅크샐러드 데이터가 없어요"
              description="데이터 수집에서 뱅크샐러드 내보내기를 가져오면 리포트가 만들어집니다."
              action={<Link href="/finance/upload" className="finance-primary">데이터 수집으로</Link>}
            />
          </div>
        </div>
      </main>
    );
  }

  const chartMonths = report.pnl.filter((row) => row.revenue > 0 || row.opexNet > 0);
  const maxAssetGroup = Math.max(...report.assetGroups.map((group) => group.amount), 1);
  const windowLabel = report.kpiWindow.length
    ? `${monthLabel(report.kpiWindow[0])}~${monthLabel(report.kpiWindow[report.kpiWindow.length - 1])} 평균`
    : "기준 기간 없음";

  // 저축 목표 (재무 시뮬레이션에서 설정한 월 저축액·저축률)
  const targetOf = (code: KpiCode) => report.targets.find((row) => row.code === code)?.value ?? 0;
  const savingGoal = targetOf("MONTHLY_SAVING");
  const rateGoal = targetOf("SAVINGS_RATE");
  const fixedGoal = targetOf("FIXED_COST_RATIO");
  const variableGoal = targetOf("VARIABLE_COST_RATIO");
  const avgNonOpNet = kpi.avgNetIncome - (kpi.avgRevenue - kpi.avgOpexNet);
  const opexLimit = kpi.avgRevenue + avgNonOpNet - savingGoal;
  const savingGap = kpi.avgNetIncome - savingGoal;
  const thisMonth = report.pnl.find((row) => row.month === report.currentMonth);
  const lastMonth = [...report.pnl].reverse().find((row) => row.month < report.currentMonth);
  const recentMonths = report.pnl.filter((row) => row.revenue > 0 || row.saved > 0).slice(-6);

  const kpiValues: Partial<Record<KpiCode, number | null>> = {
    SAVINGS_RATE: kpi.savingsRate,
    MONTHLY_SAVING: kpi.monthlySaving,
    FIXED_COST_RATIO: kpi.fixedCostRatio,
    VARIABLE_COST_RATIO: kpi.variableCostRatio,
    EMERGENCY_FUND_MONTHS: kpi.emergencyFundMonths,
    DEBT_TO_ASSET: kpi.debtToAsset,
    FINANCIAL_NET_WORTH: snapshot.financialNetWorth,
    NET_WORTH: snapshot.netWorth,
  };

  return (
    <main className="finance-page">
      <div className="finance-container space-y-6">
        <PageHeader
          eyebrow="리포트"
          title="자산·P&L 리포트"
          description={`재무현황은 ${snapshot.asOfDate} 뱅크샐러드 기준, 지표는 ${windowLabel}(마감된 달)입니다.`}
          actions={<Link href="/finance/review" className="finance-secondary">거래 검토 {report.dataQuality.reviewRequired}건</Link>}
        />

        {/* 저축 목표 */}
        <section className="finance-panel rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="finance-section-title">
              저축 목표 · 월 {won(savingGoal / 10000)}만원 (저축률 {percent(rateGoal, 0)})
            </h2>
            <Link href="/plan/simulation" className="text-sm font-medium text-gray-700 underline">목표 바꾸기</Link>
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-medium text-gray-500">저축 여력 (순이익, {windowLabel})</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-gray-950">{won(kpi.avgNetIncome)}원</p>
              <p className={`mt-1 text-sm font-semibold ${savingGap >= 0 ? "text-emerald-700" : "text-amber-700"}`}>
                {savingGap >= 0 ? `✓ 목표보다 ${won(savingGap)}원 여유` : `! 목표까지 월 ${won(-savingGap)}원 부족`}
              </p>
              <p className="mt-1 text-xs text-gray-500">저축률 {percent(kpi.savingsRate)} · 목표 {percent(rateGoal, 0)}</p>
            </div>
            <div className="rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-medium text-gray-500">실제 적립 (적금·청약 입금)</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-gray-950">{won(thisMonth?.saved ?? 0)}원</p>
              <p className="mt-1 text-xs text-gray-500">
                이번 달 · 지난달 {won(lastMonth?.saved ?? 0)}원
              </p>
              <div className="mt-2 h-2 rounded-full bg-gray-100">
                <div
                  className="h-2 rounded-full bg-[#257de0]"
                  style={{ width: `${Math.min(100, ((thisMonth?.saved ?? 0) / Math.max(savingGoal, 1)) * 100)}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-gray-500">
                목표의 {percent((thisMonth?.saved ?? 0) / Math.max(savingGoal, 1), 0)} · 여력({won(kpi.avgNetIncome)}원) 중 적립하지 않은 돈은 입출금 통장에 남아 있어요
              </p>
            </div>
            <div className="rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-medium text-gray-500">목표를 위한 월 생활비 한도</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-gray-950">{won(opexLimit)}원</p>
              <p className={`mt-1 text-sm font-semibold ${kpi.avgOpexNet <= opexLimit ? "text-emerald-700" : "text-amber-700"}`}>
                현재 {won(kpi.avgOpexNet)}원{kpi.avgOpexNet > opexLimit ? ` · 월 ${won(kpi.avgOpexNet - opexLimit)}원 줄여야 함` : " · 한도 이내"}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                고정비 {won(kpi.avgOpexFixed)} / 한도 {won(kpi.avgRevenue * fixedGoal)} ({percent(fixedGoal, 0)}) · 변동비 {won(kpi.avgOpexVariable)} / 한도{" "}
                {won(kpi.avgRevenue * variableGoal)} ({percent(variableGoal, 0)})
              </p>
            </div>
          </div>
          <div className="mt-5 overflow-x-auto">
            <table className="min-w-full text-right text-sm tabular-nums">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200">
                  <th className="py-2 pr-3 text-left font-medium">월</th>
                  <th className="py-2 pr-3 font-medium">매출</th>
                  <th className="py-2 pr-3 font-medium">생활비</th>
                  <th className="py-2 pr-3 font-medium">순이익(저축 여력)</th>
                  <th className="py-2 pr-3 font-medium">저축률</th>
                  <th className="py-2 pr-3 font-medium">실제 적립</th>
                  <th className="py-2 font-medium">목표 {won(savingGoal / 10000)}만원</th>
                </tr>
              </thead>
              <tbody>
                {recentMonths.map((row) => {
                  const rate = row.revenue > 0 ? row.netIncome / row.revenue : null;
                  const open = row.status === "OPEN";
                  return (
                    <tr key={row.month} className="border-b border-gray-100">
                      <td className="py-2 pr-3 text-left">
                        {monthLabel(row.month)}
                        <span className={`ml-1 text-[10px] font-semibold ${MONTH_STATUS[row.status].className}`}>{MONTH_STATUS[row.status].label}</span>
                      </td>
                      <td className="py-2 pr-3">{won(row.revenue)}</td>
                      <td className="py-2 pr-3">{won(row.opexNet)}</td>
                      <td className={`py-2 pr-3 font-semibold ${row.netIncome < 0 ? "text-red-600" : "text-gray-950"}`}>{won(row.netIncome)}</td>
                      <td className="py-2 pr-3">{percent(rate)}</td>
                      <td className="py-2 pr-3">{row.saved ? won(row.saved) : "-"}</td>
                      <td className="py-2">
                        {open ? (
                          <span className="text-xs text-gray-400">진행 중</span>
                        ) : row.netIncome >= savingGoal ? (
                          <span className="text-xs font-semibold text-emerald-700">✓ 달성</span>
                        ) : (
                          <span className="text-xs font-semibold text-amber-700">! {won(savingGoal - row.netIncome)} 부족</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            저축 여력 = 매출 − 생활비 + 영업외 손익(대출 상환 전). 실제 적립은 적금·청약 계좌로 들어간 금액입니다.
          </p>
        </section>

        {/* 자산 요약 */}
        <section className="grid gap-4 lg:grid-cols-[1.3fr_2fr]">
          <div className="finance-panel rounded-xl p-6">
            <p className="text-sm font-medium text-gray-500">순자산</p>
            <p className={`mt-2 text-4xl font-semibold ${snapshot.netWorth < 0 ? "text-red-600" : "text-gray-950"}`}>
              <MoneyValue value={snapshot.netWorth} />
            </p>
            <p className="mt-3 text-sm text-gray-500">
              차량 등 동산을 뺀 금융 순자산{" "}
              <span className="font-semibold text-gray-800 tabular-nums">{won(snapshot.financialNetWorth)}원</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              { label: "총자산", value: snapshot.totalAssets },
              { label: "총부채", value: snapshot.totalLiabilities },
              { label: "유동자산", value: snapshot.liquidAssets },
            ].map((item) => (
              <div key={item.label} className="finance-panel rounded-xl p-4">
                <p className="text-xs font-medium text-gray-500">{item.label}</p>
                <p className="mt-2 text-xl font-semibold text-gray-950"><MoneyValue value={item.value} /></p>
              </div>
            ))}
            <div className="finance-panel rounded-xl p-4">
              <p className="text-xs font-medium text-gray-500">신용점수</p>
              <p className="mt-2 text-xl font-semibold tabular-nums text-gray-950">
                {snapshot.creditScore ?? "-"}
                <span className="ml-1 text-xs font-medium text-gray-500">{snapshot.creditBureau}</span>
              </p>
            </div>
          </div>
        </section>

        {/* 조치 제안 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">조치 제안</h2>
          <p className="mt-1 text-xs text-gray-500">
            목표 KPI(재무 시뮬레이션에서 설정)와 대출 금리 기준(3%/5%)으로 계산한 제안입니다. 투자 상품 추천은 아닙니다.
          </p>
          <ul className="mt-4 space-y-3">
            {report.recommendations.map((item) => (
              <li key={item.id} className={`rounded-lg border border-gray-100 border-l-4 ${TONE_STYLE[item.tone].border} bg-gray-50/60 p-4`}>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={TONE_STYLE[item.tone].badge}>{TONE_STYLE[item.tone].label}</StatusBadge>
                  <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                </div>
                <p className="mt-2 text-sm leading-6 text-gray-700">{item.detail}</p>
                <p className="mt-1 text-xs text-gray-500">근거: {item.basis}</p>
              </li>
            ))}
          </ul>
        </section>

        <AiCommentPanel comment={aiComment} configured={isAiConfigured()} />

        {/* KPI */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="finance-section-title">
              월간 KPI <span className="ml-1 text-xs font-normal text-gray-500">{windowLabel}</span>
              {kpi.status === "PROVISIONAL" ? (
                <span className="ml-2 align-middle">
                  <StatusBadge tone="warning">! 잠정 · 기준 기간 검토 필요 {kpi.windowReviewCount}건</StatusBadge>
                </span>
              ) : (
                <span className="ml-2 align-middle"><StatusBadge tone="success">✓ 확정</StatusBadge></span>
              )}
            </h2>
            <Link href="/plan/simulation" className="text-sm font-medium text-gray-700 underline">
              목표 설정·시뮬레이션
            </Link>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {report.targets.filter((target) => KPI_ORDER.includes(target.code)).map((target) => {
              const value = kpiValues[target.code] ?? null;
              return (
                <KpiTile
                  key={target.code}
                  label={`${KPI_META[target.code].label} (${KPI_META[target.code].help})`}
                  value={formatKpi(target.code, value)}
                  target={`목표 ${target.comparison === "GTE" ? "≥" : "≤"} ${formatKpi(target.code, target.value)}${target.targetDate ? ` · ${target.targetDate}까지` : ""}`}
                  status={value === null ? "none" : meetsTarget(value, target) ? "good" : "warn"}
                />
              );
            })}
          </div>
        </section>

        {/* P&L */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">월별 P&L</h2>
          <p className="mt-1 text-xs text-gray-500">근로소득을 매출로, 생활비를 영업비용으로 본 관리회계 손익입니다. 저축·투자·대출원금 상환은 손익이 아닌 배분이라 빠져 있습니다. 검토 필요 거래가 남은 달은 &lsquo;잠정&rsquo;이고, 검토를 마치면 &lsquo;확정&rsquo;으로 바뀝니다.</p>
          {chartMonths.length > 0 && (
            <div className="mt-4">
              <PnlChart data={chartMonths.map((row) => ({ month: row.month, revenue: row.revenue, opexNet: row.opexNet }))} />
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-right text-sm tabular-nums">
              <thead className="text-xs text-gray-500">
                <tr className="border-b border-gray-200">
                  <th className="sticky left-0 bg-white py-2 pr-4 text-left font-medium">항목</th>
                  {report.pnl.map((row) => (
                    <th key={row.month} className="px-3 py-2 font-medium">
                      {monthLabel(row.month)}
                      <span className={`block text-[10px] font-semibold ${MONTH_STATUS[row.status].className}`}>
                        {MONTH_STATUS[row.status].label}
                        {row.status === "PROVISIONAL" ? ` ${row.reviewCount}` : ""}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-gray-700">
                {[
                  { label: "매출(근로소득)", key: "revenue" as const, strong: false },
                  { label: "고정비", key: "opexFixed" as const, strong: false },
                  { label: "변동비", key: "opexVariable" as const, strong: false },
                  { label: "비용회수", key: "opexRecovery" as const, strong: false },
                  { label: "영업이익", key: "operatingIncome" as const, strong: true },
                  { label: "영업외수익", key: "nonOpIncome" as const, strong: false },
                  { label: "영업외비용", key: "nonOpExpense" as const, strong: false },
                  { label: "순이익", key: "netIncome" as const, strong: true },
                  { label: "└ 적금·청약 적립", key: "saved" as const, strong: false },
                ].map((line) => (
                  <tr key={line.key} className={`border-b border-gray-100 ${line.strong ? "font-semibold text-gray-950" : ""}`}>
                    <td className="sticky left-0 whitespace-nowrap bg-white py-2 pr-4 text-left">{line.label}</td>
                    {report.pnl.map((row) => {
                      const value = row[line.key];
                      return (
                        <td key={row.month} className={`whitespace-nowrap px-3 py-2 ${line.strong && value < 0 ? "text-red-600" : ""}`}>
                          {value === 0 ? "-" : won(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          {/* 자산 구성 */}
          <div className="finance-panel rounded-xl p-6">
            <h2 className="finance-section-title">자산 구성</h2>
            <ul className="mt-4 space-y-4">
              {report.assetGroups.map((group) => (
                <li key={group.label}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium text-gray-800">{group.label}</span>
                    <span className="tabular-nums text-gray-700">
                      {won(group.amount)}원
                      <span className="ml-2 text-xs text-gray-500">{percent(group.amount / snapshot.totalAssets, 0)}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-full bg-gray-100">
                    <div className="h-2 rounded-full bg-[#257de0]" style={{ width: `${(group.amount / maxAssetGroup) * 100}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {group.items.map((item) => `${item.name} ${won(item.amount)}`).join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {/* 부채 */}
          <div className="finance-panel rounded-xl p-6">
            <div className="flex items-baseline justify-between">
              <h2 className="finance-section-title">부채</h2>
              <p className="text-xs text-gray-500">월 이자 약 {won(report.loanSummary.monthlyInterest)}원</p>
            </div>
            {report.loans.length === 0 ? (
              <EmptyState title="대출이 없어요" />
            ) : (
              <table className="mt-4 min-w-full text-sm">
                <thead className="text-xs text-gray-500">
                  <tr className="border-b border-gray-200 text-left">
                    <th className="py-2 font-medium">상품</th>
                    <th className="py-2 text-right font-medium">잔액</th>
                    <th className="py-2 text-right font-medium">금리</th>
                    <th className="py-2 text-right font-medium">만기</th>
                  </tr>
                </thead>
                <tbody>
                  {report.loans.map((loan) => (
                    <tr key={`${loan.productName}-${loan.balance}`} className="border-b border-gray-100">
                      <td className="py-2 pr-2 text-gray-800">{loan.productName}</td>
                      <td className="py-2 text-right tabular-nums">{won(loan.balance)}</td>
                      <td className="py-2 text-right tabular-nums">{loan.interestRate === null ? "-" : `${loan.interestRate}%`}</td>
                      <td className="py-2 text-right tabular-nums text-gray-500">{loan.maturesOn?.slice(0, 7) ?? "소득 발생 후"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* 투자 */}
        <section className="finance-panel rounded-xl p-6">
          <h2 className="finance-section-title">투자</h2>
          {report.investments.length === 0 || report.investmentSummary.valuation <= 0 ? (
            <EmptyState
              title="운용 중인 투자 자산이 없어요"
              description="증권 계좌 잔액이 0원입니다. 투자를 시작하면 뱅크샐러드 내보내기의 투자 현황으로 원금·평가금·수익률이 여기에 표시됩니다."
            />
          ) : (
            <>
              <div className="mt-3 flex flex-wrap gap-6 text-sm">
                <p>원금 <span className="font-semibold tabular-nums">{won(report.investmentSummary.principal)}원</span></p>
                <p>평가금 <span className="font-semibold tabular-nums">{won(report.investmentSummary.valuation)}원</span></p>
                <p>
                  수익률{" "}
                  <span className={`font-semibold tabular-nums ${(report.investmentSummary.returnRate ?? 0) < 0 ? "text-red-600" : "text-emerald-700"}`}>
                    {report.investmentSummary.returnRate?.toFixed(2) ?? "-"}%
                  </span>
                </p>
              </div>
              <table className="mt-4 min-w-full text-sm">
                <thead className="text-xs text-gray-500">
                  <tr className="border-b border-gray-200 text-left">
                    <th className="py-2 font-medium">상품</th>
                    <th className="py-2 text-right font-medium">원금</th>
                    <th className="py-2 text-right font-medium">평가금</th>
                    <th className="py-2 text-right font-medium">수익률</th>
                  </tr>
                </thead>
                <tbody>
                  {report.investments.map((row) => (
                    <tr key={`${row.institution}-${row.productName}`} className="border-b border-gray-100">
                      <td className="py-2 text-gray-800">{row.productName}<span className="ml-1 text-xs text-gray-500">{row.institution}</span></td>
                      <td className="py-2 text-right tabular-nums">{won(row.principal)}</td>
                      <td className="py-2 text-right tabular-nums">{won(row.valuation)}</td>
                      <td className="py-2 text-right tabular-nums">{row.returnRate === null ? "-" : `${row.returnRate}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
