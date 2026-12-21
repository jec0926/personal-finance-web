import { NextRequest, NextResponse } from "next/server";

import { getOrCreateAppUser } from "@/lib/auth/app-user";
import { isDemoEmail } from "@/lib/auth/demo";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  BanksaladDuplicateFileError,
  ingestBanksaladFile,
} from "@/lib/finance/banksalad/ingest";
import { ZipFormatError, ZipPasswordError } from "@/lib/finance/banksalad/zip";

export const runtime = "nodejs";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

/*
 * 뱅크샐러드 내보내기 업로드
 *
 * FormData
 *   file     : 뱅크샐러드 이메일 첨부 zip 또는 압축을 푼 xlsx
 *   password : zip 비밀번호 (비우면 서버의 BANKSALAD_ZIP_PASSWORD 사용)
 */
export async function POST(request: NextRequest) {
  let user;
  try {
    user = await getOrCreateAppUser();
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "사용자 확인 실패" },
      { status: 500 }
    );
  }

  if (!user) {
    return NextResponse.json({ success: false, error: "로그인이 필요합니다." }, { status: 401 });
  }
  if (isDemoEmail(user.email)) {
    return NextResponse.json({ success: false, error: "시연 모드에서는 업로드할 수 없습니다." }, { status: 403 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  const password = String(formData.get("password") ?? "").trim() || null;

  if (!(file instanceof File)) {
    return NextResponse.json({ success: false, error: "업로드할 파일이 없습니다." }, { status: 400 });
  }

  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "zip" && extension !== "xlsx") {
    return NextResponse.json(
      { success: false, error: "뱅크샐러드 zip 또는 xlsx 파일만 업로드할 수 있습니다." },
      { status: 400 }
    );
  }

  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json(
      { success: false, error: "파일이 너무 큽니다. (최대 4MB)" },
      { status: 400 }
    );
  }

  try {
    const result = await ingestBanksaladFile(supabaseAdmin, {
      userId: user.id,
      buffer: Buffer.from(await file.arrayBuffer()),
      filename: file.name,
      password,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof BanksaladDuplicateFileError) {
      return NextResponse.json(
        { success: false, duplicateFile: true, error: error.message, batch: error.batch },
        { status: 409 }
      );
    }
    if (error instanceof ZipPasswordError || error instanceof ZipFormatError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "파일 처리 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}
