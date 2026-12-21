import { NextRequest, NextResponse } from "next/server";

import { buildChatContext, type ChatPage } from "@/lib/ai/chat-context";
import { type ChatTurn, isGeminiConfigured, streamGeminiChat } from "@/lib/ai/gemini";
import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_TURNS = 20;
const MAX_CHARS = 2000;

const SYSTEM_PROMPT = `너는 사용자의 개인 재무 앱 옆에 붙어 있는 대화형 재무 코치다.
사용자는 관리회계 관점(근로소득=매출, 생활비=영업비용)으로 자기 돈을 관리한다.
매 질문마다 [화면 맥락] JSON이 함께 온다. 사용자가 지금 보고 있는 화면과 그 화면의 집계 숫자다.

규칙:
- 숫자는 반드시 [화면 맥락]에 있는 값만 근거로 쓴다. 없는 숫자는 만들지 말고 "지금 화면 데이터에는 없어요"라고 말한다.
- 계산을 할 때는 어떤 숫자로 계산했는지 짧게 보여준다. 금액은 만원 단위로 읽기 쉽게 쓴다 (예: 152만원).
- 사용자가 지금 보는 화면을 기준으로 설명하고, 다른 화면에 더 맞는 내용이면 그 화면 이름을 알려준다.
- 인사이트는 목표(저축률·월 저축 여력·고정비율·변동비율) 대비 차이와 원인, 그리고 바로 할 수 있는 행동 순서로 준다.
- 특정 종목·금융상품의 매수·매도 추천은 하지 않는다. 일반적인 원칙과 사용자의 숫자에 근거한 판단 기준은 말해도 된다.
- 재무와 상관없는 일상 대화도 자연스럽게 받아준다.
- kpiStatus나 월 status가 PROVISIONAL/OPEN이면 숫자가 바뀔 수 있다고 한 번만 언급한다.
- 한국어 "~해요"체, 기본은 짧게(10줄 이내). 사용자가 자세히 원하면 길게. 마크다운은 굵게(**), 목록(-, 1.)만 쓴다.`;

type Body = {
  messages?: { role?: string; content?: string }[];
  page?: ChatPage;
};

export async function POST(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { success: false, error: "GEMINI_API_KEY가 설정되지 않았습니다. Vercel 환경변수(로컬은 .env.local)에 키를 넣어 주세요." },
      { status: 503 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as Body;
  const turns: ChatTurn[] = (body.messages ?? [])
    .filter((row) => (row.role === "user" || row.role === "assistant") && typeof row.content === "string" && row.content.trim())
    .slice(-MAX_TURNS)
    .map((row) => ({ role: row.role === "user" ? "user" : "model", text: row.content!.slice(0, MAX_CHARS) }));

  // Gemini는 user로 시작하고 user로 끝나야 한다
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== "user") {
    return NextResponse.json({ success: false, error: "질문을 입력해 주세요." }, { status: 400 });
  }

  const page: ChatPage = {
    pathname: typeof body.page?.pathname === "string" ? body.page.pathname.slice(0, 100) : "/",
    year: Number(body.page?.year) || null,
    scenarios: Array.isArray(body.page?.scenarios) ? body.page.scenarios : null,
  };

  try {
    const startedAt = Date.now();
    const context = await buildChatContext(supabaseAdmin, user.id, page);
    const contextMs = Date.now() - startedAt;
    const last = turns[turns.length - 1];
    turns[turns.length - 1] = {
      role: "user",
      text: `[화면 맥락]\n${JSON.stringify(context)}\n\n[질문]\n${last.text}`,
    };

    const stream = await streamGeminiChat({ system: SYSTEM_PROMPT, turns, signal: request.signal });
    console.log(
      `[chat] page=${page.pathname} turns=${turns.length} contextMs=${contextMs} geminiHeadersMs=${Date.now() - startedAt - contextMs}`
    );
    return new Response(stream, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(`[chat] failed page=${page.pathname}: ${error instanceof Error ? error.message : String(error)}`);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "답변을 만들지 못했습니다." },
      { status: 502 }
    );
  }
}
