import "server-only";

import { auth } from "@/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

/*
 * 로그인 사용자를 app_users에서 찾고, 없으면 만든다.
 * (기존에는 /api/db-test 호출 시에만 생성되어
 *  첫 로그인 직후 다른 API가 401을 반환했다)
 */
export async function getOrCreateAppUser() {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();

  if (!email) {
    return null;
  }

  const { data, error } = await supabaseAdmin
    .from("app_users")
    .upsert(
      {
        email,
        display_name: session?.user?.name ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "email" }
    )
    .select("id, email")
    .single();

  if (error || !data) {
    throw new Error(`사용자 정보를 준비하지 못했습니다: ${error?.message ?? "unknown"}`);
  }

  return data as { id: string; email: string };
}
