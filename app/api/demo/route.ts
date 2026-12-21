import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { DEMO_COOKIE } from "@/lib/auth/demo";

/*
 * 시연 모드 켜기/끄기 (로그인한 사용자만)
 * POST { on: boolean }
 */
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { on?: boolean };
  const response = NextResponse.json({ success: true, demo: Boolean(body.on) });
  if (body.on) {
    response.cookies.set(DEMO_COOKIE, "1", { path: "/", sameSite: "lax", secure: true, maxAge: 60 * 60 * 24 * 7 });
  } else {
    response.cookies.delete(DEMO_COOKIE);
  }
  return response;
}
