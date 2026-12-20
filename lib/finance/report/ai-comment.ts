import "server-only";

import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { KPI_META } from "../plan/simulate";
import type { FinanceReport } from "./build-report";

/*
 * =========================================================
 * 월간 AI 코멘트 (Gemini API 무료 등급)
 *
 * - 모델에는 집계 숫자만 보낸다. 거래처 이름·개별 거래·계좌명은 보내지 않는다.
 * - 같은 숫자로는 다시 만들지 않는다 (input_hash). 숫자가 바뀌면 화면에 '데이터 바뀜' 표시.
 * - 무료 등급은 Google이 입력을 제품 개선에 쓸 수 있다 (Gemini API 약관).
 *
 * 환경변수
 *   GEMINI_API_KEY : Google AI Studio에서 발급
 *   GEMINI_MODEL   : (선택) 기본 gemini-flash-lite-latest
 * =========================================================
 */

const DEFAULT_MODEL = "gemini-flash-lite-latest";
const MAX_OUTPUT_TOKENS = 1024;

const SYSTEM_PROMPT = `너는 개인 재무 코치다. 사용자의 월간 관리회계(근로소득=매출, 생활비=영업비용) 집계 숫자를 받아 한국어로 짧게 코멘트한다.
규칙:
- 반드시 입력 숫자만 근거로 쓴다. 입력에 없는 숫자를 만들지 않는다.
- 형식: "요약" 2~3문장, 이어서 "이번 달 할 일" 3개를 번호 목록으로. 전체 600자 이내.
- 목표 KPI 대비 미달 항목을 우선 다룬다. dataStatus가 PROVISIONAL이면 숫자가 바뀔 수 있다고 한 줄 언급한다.
- 특정 금융상품·종목을 추천하지 않는다. 행동(금액·비율·순서) 위주로 제안한다.
- 말투는 "~해요"체.`;

export type AiComment = {
  content: string;
  model: string;
  createdAt: string;
  stale: boolean;
};

export class AiNotConfiguredError extends Error {
  constructor() {
    super("GEMINI_API_KEY가 설정되지 않았습니다.");
    this.name = "AiNotConfiguredError";
  }
}

export function isAiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function round(value: number | null, digits = 0) {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/* 모델에 보낼 집계 숫자 (이 객체가 바뀌면 코멘트가 '데이터 바뀜'이 된다) */
export function buildCommentInput(report: FinanceReport) {
  const window = report.pnl.filter((row) => report.kpiWindow.includes(row.month));
  return {
    month: report.kpiWindow[report.kpiWindow.length - 1] ?? null,
    dataStatus: report.kpi.status,
    pendingReviewCount: report.dataQuality.reviewRequired,
    kpi: {
      savingsRate: round(report.kpi.savingsRate, 3),
      fixedCostRatio: round(report.kpi.fixedCostRatio, 3),
      emergencyFundMonths: round(report.kpi.emergencyFundMonths, 1),
      debtToAsset: round(report.kpi.debtToAsset, 2),
    },
    targets: report.targets.map((target) => ({
      kpi: KPI_META[target.code].label,
      comparison: target.comparison === "GTE" ? ">=" : "<=",
      value: target.value,
      by: target.targetDate,
    })),
    monthlyPnl: window.map((row) => ({
      month: row.month,
      revenue: round(row.revenue),
      fixedCost: round(row.opexFixed),
      variableCost: round(row.opexVariable - row.opexRecovery),
      nonOperatingNet: round(row.nonOpIncome - row.nonOpExpense),
      netIncome: round(row.netIncome),
    })),
    balance: report.snapshot
      ? {
          liquidAssets: round(report.snapshot.liquidAssets),
          financialNetWorth: round(report.snapshot.financialNetWorth),
          netWorth: round(report.snapshot.netWorth),
          debt: round(report.loanSummary.totalBalance),
          debtRatePct: round(report.loanSummary.weightedRate, 2),
          investmentValuation: round(report.investmentSummary.valuation),
        }
      : null,
    ruleBasedFindings: report.recommendations.map((item) => item.title),
  };
}

function hashInput(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export async function getLatestComment(
  supabase: SupabaseClient,
  userId: string,
  report: FinanceReport
): Promise<AiComment | null> {
  const { data, error } = await supabase
    .from("ai_monthly_comments")
    .select("content, model, input_hash, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  return {
    content: data.content,
    model: data.model,
    createdAt: data.created_at,
    stale: data.input_hash !== hashInput(buildCommentInput(report)),
  };
}

async function callGemini(input: unknown) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AiNotConfiguredError();
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS, temperature: 0.3 },
      }),
    }
  );

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const message = json?.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Gemini 호출 실패: ${message}`);
  }

  const text = (json?.candidates?.[0]?.content?.parts ?? [])
    .map((part: { text?: string }) => part.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Gemini가 빈 응답을 보냈습니다.");

  return { text, model };
}

/* 숫자가 바뀌었을 때만 새로 만든다. force=true면 같은 숫자라도 다시 만든다. */
export async function generateMonthlyComment(
  supabase: SupabaseClient,
  userId: string,
  report: FinanceReport,
  { force = false }: { force?: boolean } = {}
): Promise<AiComment> {
  const input = buildCommentInput(report);
  const inputHash = hashInput(input);

  if (!force) {
    const latest = await getLatestComment(supabase, userId, report);
    if (latest && !latest.stale) return latest;
  }

  const { text, model } = await callGemini(input);
  const yearMonth = `${input.month ?? report.currentMonth}-01`;

  const { data, error } = await supabase
    .from("ai_monthly_comments")
    .insert({ user_id: userId, year_month: yearMonth, model, input_hash: inputHash, content: text })
    .select("created_at")
    .single();
  if (error) throw new Error(error.message);

  return { content: text, model, createdAt: data.created_at, stale: false };
}
