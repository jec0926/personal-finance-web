"use client";

import { Fragment, useState } from "react";

type IncomeItem = { name: string; category: string | null; total: number; count: number; lastMonth: string };
type IncomeAccount = {
  code: string;
  name: string;
  section: "REVENUE" | "NON_OP_INCOME";
  total: number;
  average: number;
  count: number;
  monthsWithIncome: number;
  items: IncomeItem[];
};
export type IncomeBreakdownData = { fromMonth: string; toMonth: string; monthCount: number; accounts: IncomeAccount[] };

const SECTION_LABEL: Record<IncomeAccount["section"], string> = {
  REVENUE: "매출",
  NON_OP_INCOME: "영업외수익",
};

/* 시나리오에서 어디에 반영하면 되는지 안내 */
const HINT: Record<string, string> = {
  REV_SALARY: "출발점 월 매출 · 연봉 인상률로 조정",
  REV_BONUS: "'연간 성과급'에 입력",
  REV_SIDE: "'추가 월수입'에 월평균 입력",
  NOI_INTEREST: "저축 이자율·투자 수익률로 자동 계산",
  NOI_GIFT: "일회성 · 보통 넣지 않음",
  NOI_GOV_SUPPORT: "일회성 · 보통 넣지 않음",
  NOI_ASSET_SALE: "일회성 · 보통 넣지 않음",
  NOI_OTHER: "반복되면 '추가 월수입'에 입력",
};

function won(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function monthLabel(month: string) {
  return `${month.slice(2, 4)}.${month.slice(5)}`;
}

export function IncomeBreakdownPanel({ income }: { income: IncomeBreakdownData }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (!income.accounts.length) {
    return <p className="text-sm text-gray-500">최근 12개월 수입 데이터가 없습니다.</p>;
  }

  const total = income.accounts.reduce((sum, row) => sum + row.total, 0);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-xs text-gray-500">
              <th className="py-2 text-left font-medium">항목</th>
              <th className="py-2 text-right font-medium">{income.monthCount}개월 합계</th>
              <th className="py-2 text-right font-medium">월평균</th>
              <th className="py-2 text-right font-medium">들어온 달</th>
              <th className="py-2 pl-4 text-left font-medium">시뮬레이션 반영</th>
            </tr>
          </thead>
          <tbody>
            {income.accounts.map((account) => {
              const expanded = open[account.code];
              return (
                <Fragment key={account.code}>
                  <tr
                    className="cursor-pointer border-b border-gray-100 hover:bg-gray-50"
                    onClick={() => setOpen((prev) => ({ ...prev, [account.code]: !prev[account.code] }))}
                  >
                    <td className="py-2 text-gray-800">
                      <span className="mr-1 inline-block w-3 text-gray-400">{expanded ? "▾" : "▸"}</span>
                      <span className="mr-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">
                        {SECTION_LABEL[account.section]}
                      </span>
                      {account.name}
                      <span className="ml-1 text-xs text-gray-400">{account.count}건</span>
                    </td>
                    <td className="py-2 text-right tabular-nums text-gray-700">{won(account.total)}</td>
                    <td className="py-2 text-right tabular-nums text-gray-950">{won(account.average)}</td>
                    <td className="py-2 text-right tabular-nums text-gray-600">
                      {account.monthsWithIncome}/{income.monthCount}
                    </td>
                    <td className="py-2 pl-4 text-xs text-gray-500">{HINT[account.code] ?? "-"}</td>
                  </tr>
                  {expanded &&
                    account.items.map((item) => (
                      <tr key={item.name} className="border-b border-gray-50 text-xs">
                        <td className="py-1.5 pl-10 text-gray-600">
                          {item.name}
                          {item.category && <span className="ml-1 text-gray-400">· {item.category}</span>}
                          <span className="ml-1 text-gray-400">({item.count}건, 최근 {monthLabel(item.lastMonth)})</span>
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-gray-500">{won(item.total)}</td>
                        <td className="py-1.5 text-right tabular-nums text-gray-500">{won(item.total / income.monthCount)}</td>
                        <td colSpan={2} />
                      </tr>
                    ))}
                </Fragment>
              );
            })}
            <tr className="border-t-2 border-gray-300 font-semibold">
              <td className="py-2 text-gray-950">합계</td>
              <td className="py-2 text-right tabular-nums">{won(total)}</td>
              <td className="py-2 text-right tabular-nums">{won(total / income.monthCount)}</td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">
        {monthLabel(income.fromMonth)}~{monthLabel(income.toMonth)}(이번 달 포함) 실적입니다. 성과급·멘토링처럼 앞으로도 기대되는 수입은 아래 시나리오 가정의
        &lsquo;연간 성과급&rsquo;·&lsquo;추가 월수입&rsquo;에 넣으면 매출과 저축률에 반영됩니다. 용돈·실업급여 같은 일회성 수입은 넣지 않는 것을
        권합니다. 상여·멘토링 입금이 다른 항목으로 잡혀 있다면 거래 검토에서 &lsquo;상여·성과급&rsquo;/&lsquo;부업&rsquo;으로 바꿔 주세요.
      </p>
    </div>
  );
}
