"use client";

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * 연간 P&L 선그래프 (재무 시뮬레이션의 P&L 구성과 같은 계정)
 * 범주형 색은 고정 순서: 1 파랑 · 2 주황 · 3 청록 · 4 노랑 · 5 분홍
 * 축은 하나(금액 차트는 원, 비율 차트는 %), 아직 오지 않은 달은 null로 선을 끊는다.
 */

export type YearPoint = {
  month: string; // YYYY-MM
  revenue: number | null;
  opexFixed: number | null;
  opexVariable: number | null;
  netIncome: number | null;
  cashEnd: number | null; // 현금 잉여: 월말 입출금 통장 잔액
  savingsRate: number | null;
  fixedRatio: number | null;
  variableRatio: number | null;
};

const AMOUNT_SERIES = [
  { key: "revenue", label: "매출", color: "#257de0" },
  { key: "opexFixed", label: "고정비", color: "#f47230" },
  { key: "opexVariable", label: "변동비(순)", color: "#00b894" },
  { key: "netIncome", label: "순이익(저축 여력)", color: "#f2a600" },
  { key: "cashEnd", label: "현금 잉여(월말 통장 잔액)", color: "#6a4ce2" },
] as const;

const RATIO_SERIES = [
  { key: "savingsRate", label: "저축률", color: "#257de0", target: "savings" },
  { key: "fixedRatio", label: "고정비율", color: "#f47230", target: "fixed" },
  { key: "variableRatio", label: "변동비율", color: "#00b894", target: "variable" },
] as const;

const axisTick = { fill: "#666666", fontSize: 12 };

function monthTick(month: string) {
  return `${Number(month.slice(5))}월`;
}

function manwon(value: number) {
  return `${Math.round(value / 10000).toLocaleString("ko-KR")}만`;
}

function tooltipLabel(month: unknown) {
  const text = String(month);
  return `${text.slice(0, 4)}년 ${Number(text.slice(5))}월`;
}

export function AmountLineChart({ data, savingGoal }: { data: YearPoint[]; savingGoal: number }) {
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} axisLine={{ stroke: "#d4d4d4" }} tick={axisTick} />
          <YAxis tickFormatter={manwon} tickLine={false} axisLine={false} width={56} tick={axisTick} />
          <Tooltip
            formatter={(value, name) => [
              `${Math.round(Number(value)).toLocaleString("ko-KR")}원`,
              AMOUNT_SERIES.find((series) => series.key === name)?.label ?? String(name),
            ]}
            labelFormatter={tooltipLabel}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend
            formatter={(name: string) => (
              <span className="text-xs text-gray-700">{AMOUNT_SERIES.find((series) => series.key === name)?.label ?? name}</span>
            )}
          />
          <ReferenceLine
            y={savingGoal}
            stroke="#f2a600"
            strokeDasharray="4 4"
            label={{ value: `저축 목표 ${manwon(savingGoal)}`, position: "insideTopRight", fill: "#666666", fontSize: 11 }}
          />
          {AMOUNT_SERIES.map((series) => (
            <Line
              key={series.key}
              type="monotone"
              dataKey={series.key}
              stroke={series.color}
              strokeWidth={2}
              dot={{ r: 3, strokeWidth: 2, stroke: "#ffffff", fill: series.color }}
              activeDot={{ r: 5 }}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RatioLineChart({
  data,
  targets,
}: {
  data: YearPoint[];
  targets: { savings: number; fixed: number; variable: number };
}) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} axisLine={{ stroke: "#d4d4d4" }} tick={axisTick} />
          <YAxis
            tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
            tickLine={false}
            axisLine={false}
            width={48}
            tick={axisTick}
            domain={[(min: number) => Math.min(0, Math.floor(min * 10) / 10), (max: number) => Math.max(1, Math.ceil(max * 10) / 10)]}
          />
          <Tooltip
            formatter={(value, name) => [
              `${(Number(value) * 100).toFixed(1)}%`,
              RATIO_SERIES.find((series) => series.key === name)?.label ?? String(name),
            ]}
            labelFormatter={tooltipLabel}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend
            formatter={(name: string) => {
              const series = RATIO_SERIES.find((row) => row.key === name);
              if (!series) return name;
              return (
                <span className="text-xs text-gray-700">
                  {series.label} (목표 {Math.round(targets[series.target] * 100)}%)
                </span>
              );
            }}
          />
          {RATIO_SERIES.map((series) => (
            <ReferenceLine key={`${series.key}-target`} y={targets[series.target]} stroke={series.color} strokeDasharray="4 4" strokeOpacity={0.7} />
          ))}
          {RATIO_SERIES.map((series) => (
            <Line
              key={series.key}
              type="monotone"
              dataKey={series.key}
              stroke={series.color}
              strokeWidth={2}
              dot={{ r: 3, strokeWidth: 2, stroke: "#ffffff", fill: series.color }}
              activeDot={{ r: 5 }}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* 투자·저축 자산: 월 적립액과 저축 상품 월말 잔액 */
export type SavingsPoint = { month: string; saved: number | null; savingsEnd: number | null };

const SAVINGS_SERIES = [
  { key: "savingsEnd", label: "저축 상품 잔액(월말)", color: "#257de0" },
  { key: "saved", label: "월 적립액", color: "#f47230" },
] as const;

export function SavingsLineChart({ data }: { data: SavingsPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis dataKey="month" tickFormatter={monthTick} tickLine={false} axisLine={{ stroke: "#d4d4d4" }} tick={axisTick} />
          <YAxis tickFormatter={manwon} tickLine={false} axisLine={false} width={56} tick={axisTick} />
          <Tooltip
            formatter={(value, name) => [
              `${Math.round(Number(value)).toLocaleString("ko-KR")}원`,
              SAVINGS_SERIES.find((series) => series.key === name)?.label ?? String(name),
            ]}
            labelFormatter={tooltipLabel}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend
            formatter={(name: string) => (
              <span className="text-xs text-gray-700">{SAVINGS_SERIES.find((series) => series.key === name)?.label ?? name}</span>
            )}
          />
          {SAVINGS_SERIES.map((series) => (
            <Line
              key={series.key}
              type="monotone"
              dataKey={series.key}
              stroke={series.color}
              strokeWidth={2}
              dot={{ r: 3, strokeWidth: 2, stroke: "#ffffff", fill: series.color }}
              activeDot={{ r: 5 }}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* 투자 원금 vs 평가금 추이 (API 연동 수집일 기준) */
export type InvestPoint = { date: string; principal: number; valuation: number };

const INVEST_SERIES = [
  { key: "valuation", label: "평가금", color: "#257de0" },
  { key: "principal", label: "매수 원금", color: "#f47230" },
] as const;

export function InvestLineChart({ data }: { data: InvestPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis
            dataKey="date"
            tickFormatter={(date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`}
            tickLine={false}
            axisLine={{ stroke: "#d4d4d4" }}
            tick={axisTick}
            minTickGap={24}
          />
          <YAxis tickFormatter={manwon} tickLine={false} axisLine={false} width={56} tick={axisTick} domain={["auto", "auto"]} />
          <Tooltip
            formatter={(value, name) => [
              `${Math.round(Number(value)).toLocaleString("ko-KR")}원`,
              INVEST_SERIES.find((series) => series.key === name)?.label ?? String(name),
            ]}
            labelFormatter={(date) => String(date)}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend
            formatter={(name: string) => (
              <span className="text-xs text-gray-700">{INVEST_SERIES.find((series) => series.key === name)?.label ?? name}</span>
            )}
          />
          {INVEST_SERIES.map((series) => (
            <Line
              key={series.key}
              type="monotone"
              dataKey={series.key}
              stroke={series.color}
              strokeWidth={2}
              dot={data.length <= 31 ? { r: 3, strokeWidth: 2, stroke: "#ffffff", fill: series.color } : false}
              activeDot={{ r: 5 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
