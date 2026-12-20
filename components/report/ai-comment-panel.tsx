"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { StatusBadge } from "@/components/ui/finance-ui";

type Comment = { content: string; model: string; createdAt: string; stale: boolean };

export function AiCommentPanel({ comment, configured }: { comment: Comment | null; configured: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/report/ai-comment", { method: "POST" });
      const json = await response.json();
      if (!json.success) throw new Error(json.error ?? "AI 코멘트를 만들지 못했습니다.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "오류가 발생했습니다.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="finance-panel rounded-xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="finance-section-title">AI 월간 코멘트</h2>
          {comment && comment.stale && <StatusBadge tone="warning">! 데이터가 바뀜 · 다시 만들기 권장</StatusBadge>}
          {comment && !comment.stale && <StatusBadge tone="success">✓ 최신 데이터 기준</StatusBadge>}
        </div>
        {configured && (
          <button type="button" onClick={generate} disabled={loading} className="finance-secondary">
            {loading ? "만드는 중..." : comment ? "다시 만들기" : "코멘트 만들기"}
          </button>
        )}
      </div>

      {!configured ? (
        <p className="mt-3 text-sm text-gray-500">
          Gemini API 키(GEMINI_API_KEY)를 Vercel 환경변수에 넣으면 매달 집계 숫자를 바탕으로 코멘트를 만들어 줍니다.
        </p>
      ) : comment ? (
        <>
          <div className="mt-3 whitespace-pre-line text-sm leading-7 text-gray-800">{comment.content}</div>
          <p className="mt-3 text-xs text-gray-500">
            {new Date(comment.createdAt).toLocaleString("ko-KR")} · {comment.model} · 집계 숫자만 전달 · 아래 규칙 기반 지표가 기준입니다.
          </p>
        </>
      ) : (
        <p className="mt-3 text-sm text-gray-500">아직 만든 코멘트가 없어요.</p>
      )}

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </section>
  );
}
