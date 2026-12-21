import { NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { isDemoEmail } from "@/lib/auth/demo";
import { GmailNotConfiguredError, syncBanksaladFromGmail } from "@/lib/finance/banksalad/gmail";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

/*
 * GET  : Gmail 수집 이력 (최근 20건) + 연동 설정 여부
 * POST : 지금 Gmail에서 가져오기 (Cron과 같은 동작)
 */
export async function GET() {
  const user = await getOrCreateAppUser();
  if (!user) {
    return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });
  }

  const { data, error } = await supabaseAdmin
    .from("banksalad_mail_imports")
    .select("id, received_at, subject, attachment_filename, status, inserted_count, error_message, attempt_count, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(20);

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    configured: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
    imports: data ?? [],
  });
}

export async function POST() {
  const user = await getOrCreateAppUser();
  if (!user) {
    return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });
  }
  // 시연 모드에서는 실제 메일을 가상 데이터 쪽으로 가져오지 않는다
  if (isDemoEmail(user.email)) {
    return NextResponse.json({ success: false, error: "시연 모드에서는 수집할 수 없습니다." }, { status: 403 });
  }

  try {
    const result = await syncBanksaladFromGmail(supabaseAdmin, { userId: user.id });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gmail 수집 실패" },
      { status: error instanceof GmailNotConfiguredError ? 503 : 500 }
    );
  }
}
