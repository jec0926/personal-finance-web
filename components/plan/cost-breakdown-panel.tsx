"use client";

import { Fragment, useState } from "react";

import type { KpiTarget } from "@/lib/finance/plan/simulate";

type CostItem = { name: string; category: string | null; byMonth: number[]; average: number; count: number };
type CostAccount = {
  code: string;
  name: string;
  behavior: "FIXED" | "VARIABLE" | "RECOVERY";
  byMonth: number[];
  average: number;
  count: number;
  annualized?: boolean;
  items: CostItem[];
  otherItemCount: number;
};
export type CostBreakdownData = { months: string[]; accounts: CostAccount[] };

type ObligationLike = { name: string; counterparty: string | null; endMonth: string | null; monthlyAmount: number };

const GROUPS: { behavior: CostAccount["behavior"]; title: string; note: string }[] = [
  { behavior: "FIXED", title: "고정비", note: "생활에 꼭 필요한 비용(주거·공과금·세금·통신·보험·교통·자동차) · 고정비율 KPI의 분자" },
  { behavior: "VARIABLE", title: "변동비", note: "줄이거나 끊을 수 있는 비용(구독 포함) · 시나리오 '생활비 조정' 대상" },
  { behavior: "RECOVERY", title: "비용회수 (변동비에서 차감)", note: "더치페이·환불 등 돌려받은 돈" },
];

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function manwon(value: number) {
  const abs = Math.abs(value);
  const text = abs >= 10000 ? `${(abs / 10000).toFixed(abs >= 1000000 ? 0 : 1)}만원` : `${Math.round(abs).toLocaleString("ko-KR")}원`;
  return value < 0 ? `-${text}` : text;
}

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function monthShort(month: string) {
  return `${Number(month.slice(5))}월`;
}

export function CostBreakdownPanel({
  breakdown,
  revenue,
  avgNonOpNet,
  liquid,
  targets,
  obligations,
}: {
  breakdown: CostBreakdownData;
  revenue: number;
  avgNonOpNet: number;
  liquid: number;
  targets: KpiTarget[];
  obligations: ObligationLike[];
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const sumOf = (behavior: CostAccount["behavior"]) =>
    breakdown.accounts.filter((row) => row.behavior === behavior).reduce((sum, row) => sum + row.average, 0);
  const fixed = sumOf("FIXED");
  const variableNet = sumOf("VARIABLE") - sumOf("RECOVERY");
  const opexNet = fixed + variableNet;

  const target = (code: KpiTarget["code"]) => targets.find((row) => row.code === code)?.value ?? null;
  const fixedTarget = target("FIXED_COST_RATIO");
  const savingsTarget = target("SAVINGS_RATE");
  const emergencyTarget = target("EMERGENCY_FUND_MONTHS");

  const installmentByName = new Map(
    obligations.filter((row) => row.counterparty).map((row) => [row.counterparty as string, row])
  );

  // 목표 KPI를 금액 한도로 환산
  const guides = [
    fixedTarget !== null && {
      title: `고정비율 ≤ ${pct(fixedTarget)}`,
      limitLabel: "월 고정비 한도",
      limit: revenue * fixedTarget,
      current: fixed,
      hint: "월세·보험·통신·구독 중 줄일 수 있는 것이 있는지 아래 고정비 표에서 확인하세요.",
    },
    savingsTarget !== null && {
      title: `저축률 ≥ ${pct(savingsTarget)}`,
      limitLabel: "월 생활비(영업비용) 한도",
      limit: revenue + avgNonOpNet - revenue * savingsTarget,
      current: opexNet,
      hint: `매출 ${manwon(revenue)} + 영업외 ${manwon(avgNonOpNet)} − 목표 저축액 ${manwon(revenue * savingsTarget)}`,
    },
    emergencyTarget !== null && {
      title: `비상자금 ≥ ${emergencyTarget}개월`,
      limitLabel: "필요 유동자산",
      limit: emergencyTarget * opexNet,
      current: liquid,
      reverse: true,
      hint: `월 생활비 ${manwon(opexNet)} × ${emergencyTarget}개월. 생활비를 줄이면 필요액도 줄어듭니다.`,
    },
  ].filter(Boolean) as { title: string; limitLabel: string; limit: number; current: number; reverse?: boolean; hint: string }[];

  if (!breakdown.accounts.length) {
    return <p className="text-sm text-gray-500">기준 기간의 비용 데이터가 없습니다.</p>;
  }

  return (
    <div className="space-y-5">
      {/* 목표 → 금액 한도 */}
      <div className="grid gap-3 md:grid-cols-3">
        {guides.map((guide) => {
          // reverse: 현재값이 한도 이상이어야 달성 (유동자산), 그 외는 한도 이하여야 달성
          const gap = guide.reverse ? guide.current - guide.limit : guide.limit - guide.current;
          const ok = gap >= 0;
          return (
            <div key={guide.title} className="rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500">목표 {guide.title}</p>
              <p className="mt-2 text-sm text-gray-600">
                {guide.limitLabel} <span className="font-semibold tabular-nums text-gray-950">{won(guide.limit)}</span>
              </p>
              <p className="text-sm text-gray-600">
                현재 <span className="tabular-nums">{won(guide.current)}</span>
              </p>
              <p className={`mt-2 text-sm font-semibold ${ok ? "text-emerald-700" : "text-amber-700"}`}>
                {ok
                  ? `✓ 여유 ${manwon(gap)}`
                  : guide.reverse
                    ? `! ${manwon(-gap)} 더 모아야 함`
                    : `! 월 ${manwon(-gap)} 줄여야 함`}
              </p>
              <p className="mt-1 text-xs text-gray-500">{guide.hint}</p>
            </div>
          );
        })}
      </div>

      {/* 계정별 상세 */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-xs text-gray-500">
              <th className="py-2 text-left font-medium">항목</th>
              {breakdown.months.map((month) => (
                <th key={month} className="py-2 text-right font-medium">
                  {monthShort(month)}
                </th>
              ))}
              <th className="py-2 text-right font-medium">월평균</th>
              <th className="py-2 text-right font-medium">매출 대비</th>
            </tr>
          </thead>
          <tbody>
            {GROUPS.map((group) => {
              const rows = breakdown.accounts.filter((row) => row.behavior === group.behavior);
              if (!rows.length) return null;
              const totals = breakdown.months.map((_, index) => rows.reduce((sum, row) => sum + row.byMonth[index], 0));
              const average = rows.reduce((sum, row) => sum + row.average, 0);
              return (
                <Fragment key={group.behavior}>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <td className="py-2 pl-2">
                      <span className="font-semibold text-gray-950">{group.title}</span>
                      <span className="ml-2 text-xs text-gray-500">{group.note}</span>
                    </td>
                    {totals.map((value, index) => (
                      <td key={index} className="py-2 text-right font-semibold tabular-nums">
                        {won(value)}
                      </td>
                    ))}
                    <td className="py-2 text-right font-semibold tabular-nums">{won(average)}</td>
                    <td className="py-2 pr-2 text-right font-semibold tabular-nums">
                      {revenue > 0 ? pct(average / revenue) : "-"}
                    </td>
                  </tr>
                  {rows.map((account) => {
                    const expanded = open[account.code];
                    return (
                      <Fragment key={account.code}>
                        <tr
                          className="cursor-pointer border-b border-gray-100 hover:bg-gray-50"
                          onClick={() => setOpen((prev) => ({ ...prev, [account.code]: !prev[account.code] }))}
                        >
                          <td className="py-2 pl-4 text-gray-800">
                            <span className="mr-1 inline-block w-3 text-gray-400">{expanded ? "▾" : "▸"}</span>
                            {account.name}
                            <span className="ml-1 text-xs text-gray-400">{account.count}건</span>
                            {account.annualized && (
                              <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">
                                최근 12개월 ÷ 12
                              </span>
                            )}
                          </td>
                          {account.byMonth.map((value, index) => (
                            <td key={index} className="py-2 text-right tabular-nums text-gray-700">
                              {won(value)}
                            </td>
                          ))}
                          <td className="py-2 text-right tabular-nums text-gray-950">{won(account.average)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums text-gray-500">
                            {revenue > 0 ? pct(account.average / revenue) : "-"}
                          </td>
                        </tr>
                        {expanded &&
                          account.items.map((item) => {
                            const installment = installmentByName.get(item.name);
                            return (
                              <tr key={item.name} className="border-b border-gray-50 text-xs">
                                <td className="py-1.5 pl-10 text-gray-600">
                                  {item.name}
                                  {item.category && <span className="ml-1 text-gray-400">· {item.category}</span>}
                                  <span className="ml-1 text-gray-400">({item.count}건)</span>
                                  {installment && (
                                    <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">
                                      할부 {installment.endMonth ? `~${installment.endMonth} 종료` : "진행 중"}
                                    </span>
                                  )}
                                </td>
                                {item.byMonth.map((value, index) => (
                                  <td key={index} className="py-1.5 text-right tabular-nums text-gray-500">
                                    {value ? won(value) : "-"}
                                  </td>
                                ))}
                                <td className="py-1.5 text-right tabular-nums text-gray-700">{won(item.average)}</td>
                                <td className="py-1.5 pr-2 text-right tabular-nums text-gray-400">
                                  {revenue > 0 ? pct(item.average / revenue) : "-"}
                                </td>
                              </tr>
                            );
                          })}
                        {expanded && account.otherItemCount > 0 && (
                          <tr className="border-b border-gray-50 text-xs">
                            <td colSpan={breakdown.months.length + 3} className="py-1.5 pl-10 text-gray-400">
                              외 {account.otherItemCount}곳 (금액은 위 합계에 포함)
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
            <tr className="border-t-2 border-gray-300">
              <td className="py-2 pl-2 font-semibold text-gray-950">영업비용 합계 (고정 + 변동 − 회수)</td>
              {breakdown.months.map((_, index) => {
                const value = breakdown.accounts.reduce(
                  (sum, row) => sum + (row.behavior === "RECOVERY" ? -row.byMonth[index] : row.byMonth[index]),
                  0
                );
                return (
                  <td key={index} className="py-2 text-right font-semibold tabular-nums">
                    {won(value)}
                  </td>
                );
              })}
              <td className="py-2 text-right font-semibold tabular-nums">{won(opexNet)}</td>
              <td className="py-2 pr-2 text-right font-semibold tabular-nums">{revenue > 0 ? pct(opexNet / revenue) : "-"}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">
        행을 누르면 거래처별 금액이 펼쳐집니다. 자동차세·지방세처럼 1년에 몇 번만 내는 세금은 최근 12개월 합계를 12로 나눠 월평균에 넣었습니다(월별 칸에는 실제 낸 달만 표시). 분류가 틀린 항목은 거래 검토에서 고치면 이 표와 시뮬레이션에 바로 반영됩니다.
      </p>
    </div>
  );
}
