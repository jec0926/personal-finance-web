import { NextRequest, NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { ASSET_CLASSES, type AssetClass } from "@/lib/finance/invest/portfolio-meta";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/* PUT: 자산군 목표 비중 저장 { targets: { CASH: 20, SAVINGS: 30, STOCK: 40, CRYPTO: 10 } } (합계 100) */
export async function PUT(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { targets?: Partial<Record<AssetClass, number>> };
  const rows = ASSET_CLASSES.map((key) => ({ key, value: Number(body.targets?.[key] ?? 0) }));

  if (rows.some((row) => !Number.isFinite(row.value) || row.value < 0 || row.value > 100)) {
    return NextResponse.json({ success: false, error: "비중은 0~100% 사이로 입력해 주세요." }, { status: 400 });
  }
  const sum = rows.reduce((total, row) => total + row.value, 0);
  if (Math.abs(sum - 100) > 0.01) {
    return NextResponse.json({ success: false, error: `비중 합계가 100%여야 합니다 (지금 ${sum}%).` }, { status: 400 });
  }

  const { error } = await supabaseAdmin.from("portfolio_targets").upsert(
    rows.map((row) => ({
      user_id: user.id,
      asset_class: row.key,
      target_pct: Math.round(row.value * 100) / 100,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: "user_id,asset_class" }
  );
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
