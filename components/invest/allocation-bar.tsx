"use client";

import { useState } from "react";

type Segment = { key: string; label: string; color: string; value: number; amount?: number };

function manwon(value: number) {
  return `${Math.round(value / 10000).toLocaleString("ko-KR")}만원`;
}

/* 자산군 비중 막대 (지금 / 목표). 칸 사이 2px 간격, 마우스를 올리면 금액·비중 표시 */
export function AllocationBar({ title, segments, empty }: { title: string; segments: Segment[]; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = segments.reduce((sum, row) => sum + row.value, 0);
  const visible = segments.filter((row) => row.value > 0);
  const active = visible.find((row) => row.key === hover) ?? null;

  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-medium text-gray-600">{title}</span>
        <span className="h-4 text-gray-500 tabular-nums">
          {active
            ? `${active.label} ${((active.value / total) * 100).toFixed(1)}%${active.amount !== undefined ? ` · ${manwon(active.amount)}` : ""}`
            : ""}
        </span>
      </div>
      {total <= 0 ? (
        <div className="mt-1.5 flex h-7 items-center rounded-md bg-gray-100 px-3 text-xs text-gray-500">{empty ?? "데이터 없음"}</div>
      ) : (
        <div className="mt-1.5 flex h-7 gap-[2px] overflow-hidden rounded-md" onMouseLeave={() => setHover(null)}>
          {visible.map((row) => {
            const share = row.value / total;
            return (
              <div
                key={row.key}
                className="flex h-full items-center justify-center text-[11px] font-semibold text-white transition-opacity"
                style={{
                  width: `${share * 100}%`,
                  minWidth: 4,
                  backgroundColor: row.color,
                  opacity: hover && hover !== row.key ? 0.45 : 1,
                }}
                onMouseEnter={() => setHover(row.key)}
                aria-label={`${row.label} ${(share * 100).toFixed(1)}%`}
              >
                {share >= 0.08 ? `${Math.round(share * 100)}%` : ""}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
