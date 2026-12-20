"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * 월별 매출(근로소득) vs 영업비용(순)
 * 두 계열 → 범주형 1·2번 색(파랑·주황), 범례 + 툴팁.
 * 표 보기는 같은 화면의 P&L 표가 맡는다.
 */
const SERIES = {
  revenue: { label: "매출(근로소득)", color: "#257de0" },
  opexNet: { label: "영업비용(순)", color: "#f47230" },
} as const;

type Point = { month: string; revenue: number; opexNet: number };

function manwon(value: number) {
  return `${Math.round(value / 10000).toLocaleString("ko-KR")}만`;
}

export function PnlChart({ data }: { data: Point[] }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis
            dataKey="month"
            tickFormatter={(month: string) => `${Number(month.slice(5))}월`}
            tickLine={false}
            axisLine={{ stroke: "#d4d4d4" }}
            tick={{ fill: "#666666", fontSize: 12 }}
          />
          <YAxis
            tickFormatter={manwon}
            tickLine={false}
            axisLine={false}
            width={52}
            tick={{ fill: "#666666", fontSize: 12 }}
          />
          <Tooltip
            cursor={{ fill: "rgba(0,0,0,0.04)" }}
            formatter={(value, name) => [
              `${Math.round(Number(value)).toLocaleString("ko-KR")}원`,
              SERIES[name as keyof typeof SERIES]?.label ?? String(name),
            ]}
            labelFormatter={(month) => `${String(month).replace("-", "년 ")}월`}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend
            formatter={(name: string) => (
              <span className="text-xs text-gray-600">
                {SERIES[name as keyof typeof SERIES]?.label ?? name}
              </span>
            )}
            iconType="circle"
            iconSize={8}
          />
          {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((key) => (
            <Bar
              key={key}
              dataKey={key}
              fill={SERIES[key].color}
              radius={[4, 4, 0, 0]}
              maxBarSize={18}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
