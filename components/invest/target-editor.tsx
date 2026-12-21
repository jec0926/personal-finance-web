"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ASSET_CLASS_META, ASSET_CLASSES, type AssetClass } from "@/lib/finance/invest/portfolio-meta";

/* 자산군 목표 비중 입력 (합계 100%) */
export function TargetEditor({ initial }: { initial: Record<AssetClass, number> | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(initial === null);
  const [values, setValues] = useState<Record<AssetClass, number>>(
    initial ?? { CASH: 20, SAVINGS: 30, STOCK: 40, CRYPTO: 10 }
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sum = ASSET_CLASSES.reduce((total, key) => total + (Number(values[key]) || 0), 0);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/portfolio/targets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targets: values }),
      });
      const json = await response.json();
      if (!json.success) throw new Error(json.error ?? "저장하지 못했습니다.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="finance-secondary" onClick={() => setOpen(true)}>
        목표 비중 수정
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <p className="text-sm font-semibold text-gray-900">자산군 목표 비중</p>
      <p className="mt-1 text-xs text-gray-500">합계가 100%가 되도록 입력하세요. 차량 등 동산은 포함하지 않습니다.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {ASSET_CLASSES.map((key) => (
          <label key={key} className="text-xs text-gray-600">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: ASSET_CLASS_META[key].color }} />
              {ASSET_CLASS_META[key].label}
            </span>
            <span className="mt-1 flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                className="finance-control w-full text-right"
                value={values[key]}
                onChange={(event) => setValues((rows) => ({ ...rows, [key]: Number(event.target.value) }))}
              />
              <span>%</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`text-sm tabular-nums ${Math.abs(sum - 100) < 0.01 ? "text-emerald-700" : "text-amber-700"}`}>
          합계 {sum}%
        </span>
        <button type="button" className="finance-primary" disabled={saving || Math.abs(sum - 100) > 0.01} onClick={save}>
          {saving ? "저장 중…" : "저장"}
        </button>
        {initial && (
          <button type="button" className="finance-secondary" onClick={() => setOpen(false)}>
            취소
          </button>
        )}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </div>
  );
}
