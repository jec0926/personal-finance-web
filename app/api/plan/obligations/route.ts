import { NextRequest, NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/*
 * 할부·정기 지출 일정
 * POST   : 등록   { name, kind, monthlyAmount, startMonth, endMonth, counterparty? }
 * PATCH  : 수정   { id, ...같은 필드 }
 * DELETE : 삭제   ?id=
 */

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const KINDS = new Set(["INSTALLMENT", "SUBSCRIPTION", "OTHER"]);

type Input = {
  id?: string;
  name?: string;
  kind?: string;
  monthlyAmount?: number;
  startMonth?: string;
  endMonth?: string | null;
  counterparty?: string | null;
  isActive?: boolean;
};

function validate(input: Input) {
  const name = String(input.name ?? "").trim();
  const amount = Number(input.monthlyAmount);
  const endMonth = input.endMonth ? String(input.endMonth) : null;

  if (!name || name.length > 80) return "이름을 확인해주세요.";
  if (!KINDS.has(String(input.kind))) return "구분을 확인해주세요.";
  if (!Number.isFinite(amount) || amount <= 0) return "월 금액을 확인해주세요.";
  if (!MONTH_PATTERN.test(String(input.startMonth))) return "시작 월(YYYY-MM)을 확인해주세요.";
  if (endMonth && !MONTH_PATTERN.test(endMonth)) return "종료 월(YYYY-MM)을 확인해주세요.";
  if (endMonth && endMonth < String(input.startMonth)) return "종료 월이 시작 월보다 빠릅니다.";

  return {
    name,
    kind: String(input.kind),
    monthly_amount: Math.round(amount),
    start_month: `${input.startMonth}-01`,
    end_month: endMonth ? `${endMonth}-01` : null,
    counterparty: input.counterparty ? String(input.counterparty).slice(0, 120) : null,
    is_active: input.isActive ?? true,
    updated_at: new Date().toISOString(),
  };
}

export async function POST(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  const row = validate((await request.json()) as Input);
  if (typeof row === "string") return NextResponse.json({ success: false, error: row }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("plan_obligations")
    .insert({ ...row, user_id: user.id })
    .select("id")
    .single();
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

  return NextResponse.json({ success: true, id: data.id });
}

export async function PATCH(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  const input = (await request.json()) as Input;
  if (!input.id) return NextResponse.json({ success: false, error: "id가 없습니다." }, { status: 400 });

  const row = validate(input);
  if (typeof row === "string") return NextResponse.json({ success: false, error: row }, { status: 400 });

  const { error } = await supabaseAdmin
    .from("plan_obligations")
    .update(row)
    .eq("id", input.id)
    .eq("user_id", user.id);
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const user = await getOrCreateAppUser();
  if (!user) return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });

  const id = request.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ success: false, error: "id가 없습니다." }, { status: 400 });

  const { error } = await supabaseAdmin.from("plan_obligations").delete().eq("id", id).eq("user_id", user.id);
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
