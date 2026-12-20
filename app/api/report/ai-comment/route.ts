import { NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { AiNotConfiguredError, generateMonthlyComment } from "@/lib/finance/report/ai-comment";
import { buildFinanceReport } from "@/lib/finance/report/build-report";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

/* POST: 월간 AI 코멘트 생성 (같은 숫자면 저장된 코멘트를 그대로 돌려준다) */
export async function POST() {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  try {
    const report = await buildFinanceReport(supabaseAdmin, user.id);
    const comment = await generateMonthlyComment(supabaseAdmin, user.id, report);
    return NextResponse.json({ success: true, comment });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "AI 코멘트를 만들지 못했습니다." },
      { status: error instanceof AiNotConfiguredError ? 503 : 500 }
    );
  }
}
