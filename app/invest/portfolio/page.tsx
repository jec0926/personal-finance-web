import { redirect } from "next/navigation";

import { AllocationBar } from "@/components/invest/allocation-bar";
import { TargetEditor } from "@/components/invest/target-editor";
import { EmptyState, PageHeader, StatusBadge } from "@/components/ui/finance-ui";
import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { buildPortfolio, type PortfolioClass, type PortfolioSource } from "@/lib/finance/invest/portfolio";
import type { AssetClass } from "@/lib/finance/invest/portfolio-meta";
import { supabaseAdmin } from "@/lib/supabase/admin";

/*
 * 종합 포트폴리오: 여유 현금 · 적금 · 주식 · 코인을 한 화면에서
 *  - 지금 비중 vs 목표 비중, 목표까지 옮겨야 할 금액
 *  - 자산군별 보유 내역과 수익률
 *  - 데이터 출처별 마지막 수집 시각 (노트북 수집기가 멈추면 오래된 값임을 표시)
 */

export const dynamic = "force-dynamic";

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function manwon(value: number) {
  const rounded = Math.round(value / 10000);
  return `${rounded.toLocaleString("ko-KR")}만원`;
}

function signedManwon(value: number) {
  const rounded = Math.round(value / 10000);
  if (rounded === 0) return "유지";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toLocaleString("ko-KR")}만원`;
}

function rate(value: number | null) {
  if (value === null) return "-";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function rateTone(value: number | null) {
  if (value === null || Math.abs(value) < 0.05) return "text-gray-600";
  return value > 0 ? "text-red-600" : "text-blue-600";
}

function sourceAge(source: PortfolioSource) {
  const time = new Date(source.kind === "BANKSALAD" ? `${source.asOf}T23:59:59+09:00` : source.asOf).getTime();
  const hours = (Date.now() - time) / 3_600_000;
  const label =
    source.kind === "BANKSALAD"
      ? `${source.asOf.slice(5).replace("-", "/")} 기준`
      : new Date(source.asOf).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const stale = source.kind === "BROKER" ? hours > 48 : hours > 24 * 10;
  return { label, stale };
}

function Tile({ label, value, sub, valueClass }: { label: string; value: string; sub?: string; valueClass?: string }) {
  return (
    <div className="finance-panel rounded-xl p-4">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-2 text-xl font-semibold tabular-nums ${valueClass ?? "text-gray-950"}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function ClassPanel({ row }: { row: PortfolioClass }) {
  const showReturn = row.key === "STOCK" || row.key === "CRYPTO";
  return (
    <section className="finance-panel rounded-xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-950">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: row.color }} />
            {row.label}
          </h3>
          <p className="mt-0.5 text-xs text-gray-500">{row.help}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold tabular-nums text-gray-950">{manwon(row.amount)}</p>
          <p className="text-xs tabular-nums text-gray-500">
            비중 {(row.weight * 100).toFixed(1)}%
            {showReturn && row.returnRate !== null && (
              <span className={`ml-1.5 font-semibold ${rateTone(row.returnRate)}`}>{rate(row.returnRate)}</span>
            )}
          </p>
        </div>
      </div>

      {row.items.length === 0 ? (
        <p className="mt-4 rounded-lg bg-gray-50 px-3 py-4 text-center text-xs text-gray-500">
          {row.key === "STOCK"
            ? "보유 주식이 없어요. 한국투자증권 수집기를 연결하면 종목별로 표시됩니다."
            : row.key === "CRYPTO"
              ? "보유 코인이 없어요. 업비트 수집기(npm run sync:upbit)를 실행해 주세요."
              : "해당 자산이 없어요."}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-sm tabular-nums">
            <thead className="text-xs text-gray-500">
              <tr className="border-b border-gray-200">
                <th className="py-2 pr-3 text-left font-medium">{showReturn ? "종목" : "계좌·상품"}</th>
                <th className="py-2 pr-3 text-left font-medium">출처</th>
                {showReturn && <th className="py-2 pr-3 text-right font-medium">원금</th>}
                <th className="py-2 pr-3 text-right font-medium">평가금</th>
                {showReturn && <th className="py-2 text-right font-medium">수익률</th>}
              </tr>
            </thead>
            <tbody>
              {row.items.map((item, index) => (
                <tr key={`${item.source}-${item.name}-${index}`} className="border-b border-gray-100 last:border-0">
                  <td className="py-2 pr-3">
                    <span className="text-gray-900">{item.name}</span>
                    {item.symbol && <span className="ml-1.5 text-xs text-gray-400">{item.symbol}</span>}
                  </td>
                  <td className="py-2 pr-3 text-xs text-gray-500">
                    {item.source}
                    {item.type && <span className="ml-1 text-gray-400">· {item.type}</span>}
                  </td>
                  {showReturn && <td className="py-2 pr-3 text-right text-gray-600">{item.principal === null ? "-" : won(item.principal)}</td>}
                  <td className="py-2 pr-3 text-right text-gray-900">{won(item.amount)}</td>
                  {showReturn && <td className={`py-2 text-right font-medium ${rateTone(item.returnRate)}`}>{rate(item.returnRate)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default async function PortfolioPage() {
  const user = await getOrCreateAppUser();
  if (!user) redirect("/login");

  const portfolio = await buildPortfolio(supabaseAdmin, user.id);
  const { classes, total } = portfolio;
  const byKey = Object.fromEntries(classes.map((row) => [row.key, row])) as Record<AssetClass, PortfolioClass>;
  const safeShare = total > 0 ? (byKey.CASH.amount + byKey.SAVINGS.amount) / total : 0;
  const profit = portfolio.invested.valuation - portfolio.invested.principal;
  const biggestGap = portfolio.hasTargets
    ? [...classes].sort((a, b) => Math.abs(b.rebalance ?? 0) - Math.abs(a.rebalance ?? 0))[0]
    : null;
  const initialTargets = portfolio.hasTargets
    ? (Object.fromEntries(classes.map((row) => [row.key, row.targetPct ?? 0])) as Record<AssetClass, number>)
    : null;

  return (
    <main className="finance-page">
      <div className="finance-container space-y-6">
        <PageHeader
          eyebrow="투자"
          title="종합 포트폴리오"
          description="여유 현금·적금·주식·코인을 한곳에 모아 지금 비중과 목표 비중을 비교합니다. 실제 매매는 노트북에서 하고, 이 화면은 현황과 판단을 돕습니다."
          actions={
            <div className="flex flex-wrap gap-1.5">
              {portfolio.sources.map((source) => {
                const age = sourceAge(source);
                return (
                  <StatusBadge key={source.label} tone={age.stale ? "warning" : "neutral"}>
                    {source.label} {age.label}
                    {age.stale ? " · 오래됨" : ""}
                  </StatusBadge>
                );
              })}
            </div>
          }
        />

        {total <= 0 ? (
          <div className="finance-panel rounded-xl">
            <EmptyState title="아직 자산 데이터가 없어요" description="뱅크샐러드 재무현황을 올리거나 업비트 수집기를 실행하면 표시됩니다." />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="총 운용 자산" value={manwon(total)} sub="차량 등 동산 제외" />
              <Tile
                label="투자 평가손익 (주식·코인)"
                value={portfolio.invested.principal > 0 ? `${profit >= 0 ? "+" : "−"}${manwon(Math.abs(profit))}` : "-"}
                valueClass={portfolio.invested.principal > 0 ? rateTone(portfolio.invested.returnRate) : undefined}
                sub={
                  portfolio.invested.principal > 0
                    ? `원금 ${manwon(portfolio.invested.principal)} · ${rate(portfolio.invested.returnRate)}`
                    : "보유 종목 없음"
                }
              />
              <Tile label="안전자산 비중" value={`${(safeShare * 100).toFixed(1)}%`} sub="여유 현금 + 적금·예금" />
              <Tile
                label="목표 대비 가장 큰 차이"
                value={biggestGap ? signedManwon(biggestGap.rebalance ?? 0) : "목표 미설정"}
                sub={biggestGap ? `${biggestGap.label} (지금 ${(biggestGap.weight * 100).toFixed(1)}% → 목표 ${biggestGap.targetPct}%)` : "아래에서 목표 비중을 정해 주세요"}
              />
            </div>

            {/* 자산 배분 */}
            <section className="finance-panel rounded-xl p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="finance-section-title">자산 배분</h2>
                  <p className="mt-1 text-xs text-gray-500">
                    리밸런싱 금액은 총 운용 자산을 그대로 두고 목표 비중에 맞출 때 자산군별로 더 넣거나(+) 빼야(−) 할 금액입니다.
                  </p>
                </div>
                {initialTargets && <TargetEditor initial={initialTargets} />}
              </div>

              <div className="mt-5 space-y-3">
                <AllocationBar
                  title="지금"
                  segments={classes.map((row) => ({ key: row.key, label: row.label, color: row.color, value: row.amount, amount: row.amount }))}
                />
                <AllocationBar
                  title="목표"
                  empty="목표 비중을 아직 정하지 않았어요"
                  segments={classes.map((row) => ({
                    key: row.key,
                    label: row.label,
                    color: row.color,
                    value: row.targetPct ?? 0,
                    amount: row.targetPct === null ? undefined : (total * row.targetPct) / 100,
                  }))}
                />
              </div>

              {!initialTargets && (
                <div className="mt-5">
                  <TargetEditor initial={null} />
                </div>
              )}

              <div className="mt-5 overflow-x-auto">
                <table className="min-w-full text-sm tabular-nums">
                  <thead className="text-xs text-gray-500">
                    <tr className="border-b border-gray-200">
                      <th className="py-2 pr-3 text-left font-medium">자산군</th>
                      <th className="py-2 pr-3 text-right font-medium">금액</th>
                      <th className="py-2 pr-3 text-right font-medium">지금 비중</th>
                      <th className="py-2 pr-3 text-right font-medium">목표 비중</th>
                      <th className="py-2 pr-3 text-right font-medium">리밸런싱</th>
                      <th className="py-2 text-right font-medium">수익률</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classes.map((row) => (
                      <tr key={row.key} className="border-b border-gray-100">
                        <td className="py-2 pr-3">
                          <span className="flex items-center gap-2 text-gray-900">
                            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: row.color }} />
                            {row.label}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-right text-gray-900">{won(row.amount)}</td>
                        <td className="py-2 pr-3 text-right">{(row.weight * 100).toFixed(1)}%</td>
                        <td className="py-2 pr-3 text-right text-gray-600">{row.targetPct === null ? "-" : `${row.targetPct}%`}</td>
                        <td
                          className={`py-2 pr-3 text-right font-medium ${
                            row.rebalance === null || Math.abs(row.rebalance) < 10000
                              ? "text-gray-500"
                              : row.rebalance > 0
                                ? "text-emerald-700"
                                : "text-amber-700"
                          }`}
                        >
                          {row.rebalance === null ? "-" : signedManwon(row.rebalance)}
                        </td>
                        <td className={`py-2 text-right ${rateTone(row.returnRate)}`}>{rate(row.returnRate)}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td className="py-2 pr-3 text-gray-950">합계</td>
                      <td className="py-2 pr-3 text-right text-gray-950">{won(total)}</td>
                      <td className="py-2 pr-3 text-right">100%</td>
                      <td className="py-2 pr-3 text-right text-gray-600">{portfolio.hasTargets ? "100%" : "-"}</td>
                      <td className="py-2 pr-3" />
                      <td className="py-2" />
                    </tr>
                  </tbody>
                </table>
              </div>

              {portfolio.excluded.length > 0 && (
                <p className="mt-3 text-xs text-gray-500">
                  제외한 자산: {portfolio.excluded.map((row) => `${row.label} ${manwon(row.amount)}`).join(" · ")} (운용 대상이 아니라 비중 계산에서 뺐어요)
                </p>
              )}
            </section>

            {/* 자산군별 보유 내역 */}
            <div className="grid gap-4 lg:grid-cols-2">
              {classes.map((row) => (
                <ClassPanel key={row.key} row={row} />
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
