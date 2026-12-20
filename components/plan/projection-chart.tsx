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
 * 시나리오별 KPI 추이 (최대 3개 → 범주형 1~3번 색, 모든 쌍 검증된 조합)
 * 목표값은 회색 점선 기준선. 표 보기는 같은 화면의 연도별 요약 표.
 */
export const SCENARIO_COLORS = ["#257de0", "#f47230", "#00b894"];

type Props = {
  data: Record<string, number | string | null>[];
  series: { key: string; name: string }[];
  target: number | null;
  format: (value: number) => string;
};

export function ProjectionChart({ data, series, target, format }: Props) {
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 16, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eeeeee" />
          <XAxis
            dataKey="month"
            tickFormatter={(month: string) => (month.endsWith("-01") ? `${month.slice(2, 4)}년` : "")}
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "#d4d4d4" }}
            tick={{ fill: "#666666", fontSize: 12 }}
          />
          <YAxis
            tickFormatter={(value: number) => format(value)}
            tickLine={false}
            axisLine={false}
            width={72}
            tick={{ fill: "#666666", fontSize: 12 }}
          />
          <Tooltip
            formatter={(value, name) => [format(Number(value)), String(name)]}
            labelFormatter={(month) => `${String(month).replace("-", "년 ")}월`}
            contentStyle={{ borderRadius: 8, borderColor: "#e5e5e5", fontSize: 12 }}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "#4b5563" }} />
          {target !== null && (
            <ReferenceLine
              y={target}
              stroke="#9ca3af"
              strokeDasharray="4 4"
              label={{ value: `목표 ${format(target)}`, position: "insideTopLeft", fill: "#6b7280", fontSize: 11 }}
            />
          )}
          {series.map((item, index) => (
            <Line
              key={item.key}
              type="monotone"
              dataKey={item.key}
              name={item.name}
              stroke={SCENARIO_COLORS[index]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "#ffffff" }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
