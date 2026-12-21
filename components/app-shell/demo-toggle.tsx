"use client";

import { useState, useSyncExternalStore } from "react";

const COOKIE = "pf_demo";

function readDemo() {
  return document.cookie.split("; ").some((part) => part === `${COOKIE}=1`);
}

function useDemoMode() {
  return useSyncExternalStore(
    () => () => {},
    readDemo,
    () => false
  );
}

async function setDemo(on: boolean) {
  await fetch("/api/demo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ on }),
  });
  window.location.reload();
}

/* 사이드바·모바일 헤더용 시연 모드 스위치 */
export function DemoToggle({ compact = false }: { compact?: boolean }) {
  const demo = useDemoMode();
  const [busy, setBusy] = useState(false);

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void setDemo(!demo);
      }}
      className={`rounded-lg px-3 py-2 text-xs font-semibold ${
        demo ? "bg-amber-500 text-white hover:bg-amber-600" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
      } ${compact ? "" : "w-full"}`}
      aria-pressed={demo}
    >
      {busy ? "전환 중..." : demo ? "시연 모드 끄기" : "시연 모드 켜기"}
    </button>
  );
}

/* 시연 모드일 때 화면 맨 위에 띄우는 안내 */
export function DemoBanner() {
  const demo = useDemoMode();
  if (!demo) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-semibold text-amber-800">
      시연 모드 · 화면의 모든 숫자는 가상 데이터입니다
    </div>
  );
}
