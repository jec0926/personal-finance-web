import { NextRequest, NextResponse } from "next/server";

import { GmailNotConfiguredError, syncBanksaladFromGmail } from "@/lib/finance/banksalad/gmail";
import { generateMonthlyComment, isAiConfigured } from "@/lib/finance/report/ai-comment";
import { buildFinanceReport } from "@/lib/finance/report/build-report";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

/*
 * Vercel Cron: 매일 Gmail에서 뱅크샐러드 내보내기 메일을 가져온다.
 *
 * 로그인 세션이 없는 호출이므로 proxy(auth)에서 /api/cron/* 은 통과시키고,
 * 여기서 Vercel이 보내는 "Authorization: Bearer <CRON_SECRET>"를 확인한다.
 * 적재 대상 사용자는 ALLOWED_EMAIL (이 앱의 유일한 사용자).
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: "unauthorized" }, { status: 401 });
  }

  const email = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ success: false, error: "ALLOWED_EMAIL이 없습니다." }, { status: 500 });
  }

  const { data: user, error: userError } = await supabaseAdmin
    .from("app_users")
    .upsert({ email, updated_at: new Date().toISOString() }, { onConflict: "email" })
    .select("id")
    .single();

  if (userError || !user) {
    return NextResponse.json(
      { success: false, error: userError?.message ?? "사용자 확인 실패" },
      { status: 500 }
    );
  }

  try {
    const result = await syncBanksaladFromGmail(supabaseAdmin, { userId: user.id });
    const failed = result.outcomes.filter((outcome) => outcome.status === "FAILED");

    // 실패 내용은 런타임 로그에 남긴다 (메일 제목·파일명은 남기지 않음)
    for (const outcome of failed) {
      console.error("banksalad gmail import failed:", outcome.error);
    }

    const imported = result.outcomes.filter((outcome) => outcome.status === "IMPORTED").length;

    // 새 데이터가 들어왔으면 월간 AI 코멘트도 갱신 (숫자가 같으면 다시 만들지 않음)
    let aiComment: "UPDATED" | "SKIPPED" | "FAILED" = "SKIPPED";
    if (imported > 0 && isAiConfigured()) {
      try {
        const report = await buildFinanceReport(supabaseAdmin, user.id);
        await generateMonthlyComment(supabaseAdmin, user.id, report);
        aiComment = "UPDATED";
      } catch (error) {
        aiComment = "FAILED";
        console.error("ai comment failed:", error instanceof Error ? error.message : error);
      }
    }

    return NextResponse.json({
      success: failed.length === 0,
      matchedMessages: result.matchedMessages,
      aiComment,
      imported,
      duplicate: result.outcomes.filter((outcome) => outcome.status === "DUPLICATE").length,
      skipped: result.outcomes.filter((outcome) => outcome.status === "SKIPPED").length,
      failed: failed.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail 수집 실패";
    console.error("banksalad gmail sync error:", message);
    return NextResponse.json(
      { success: false, error: message },
      { status: error instanceof GmailNotConfiguredError ? 503 : 500 }
    );
  }
}
