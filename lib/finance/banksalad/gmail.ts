import "server-only";

import type { Readable } from "node:stream";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ImapFlow } from "imapflow";
import type { MessageStructureObject } from "imapflow";

import { BanksaladDuplicateFileError, ingestBanksaladFile } from "./ingest";

/*
 * =========================================================
 * Gmail 자동 수집
 *
 * 뱅크샐러드 '내보내기'는 암호 걸린 zip을 메일로 보내 준다.
 * Gmail IMAP(앱 비밀번호)으로 해당 메일을 찾아 첨부를 내려받고
 * 업로드와 같은 ingestBanksaladFile()로 적재한다.
 *
 * 환경변수
 *   GMAIL_USER              : 메일을 받는 Gmail 주소
 *   GMAIL_APP_PASSWORD      : Google 계정 > 보안 > 앱 비밀번호 (16자리)
 *   BANKSALAD_GMAIL_QUERY   : (선택) Gmail 검색식. 기본값 DEFAULT_QUERY
 *   BANKSALAD_ZIP_PASSWORD  : zip 비밀번호
 * =========================================================
 */

const DEFAULT_QUERY = "from:banksalad has:attachment newer_than:30d";
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGES_PER_RUN = 10;

export class GmailNotConfiguredError extends Error {
  constructor() {
    super("Gmail 연동 설정(GMAIL_USER, GMAIL_APP_PASSWORD)이 없습니다.");
    this.name = "GmailNotConfiguredError";
  }
}

export type MailImportOutcome = {
  messageKey: string;
  subject: string | null;
  receivedAt: string | null;
  filename: string;
  status: "IMPORTED" | "DUPLICATE" | "FAILED" | "SKIPPED";
  insertedCount?: number;
  error?: string;
};

export type GmailSyncResult = {
  query: string;
  matchedMessages: number;
  outcomes: MailImportOutcome[];
};

type AttachmentPart = {
  part: string;
  filename: string;
  size: number;
};

function attachmentFilename(node: MessageStructureObject) {
  return (
    node.dispositionParameters?.filename ??
    node.parameters?.name ??
    null
  );
}

/* 첨부 중 zip/xlsx만 고른다 */
function findBanksaladAttachments(node: MessageStructureObject | undefined): AttachmentPart[] {
  if (!node) return [];

  const found: AttachmentPart[] = [];
  const filename = attachmentFilename(node);

  if (node.part && filename && /\.(zip|xlsx)$/i.test(filename)) {
    found.push({ part: node.part, filename, size: node.size ?? 0 });
  }

  for (const child of node.childNodes ?? []) {
    found.push(...findBanksaladAttachments(child));
  }

  return found;
}

async function readStream(stream: Readable, maxBytes: number) {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error("첨부 파일이 너무 큽니다.");
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks);
}

/* Gmail '전체보관함'(라벨/보관 처리된 메일 포함). 없으면 INBOX */
async function resolveAllMailPath(client: ImapFlow) {
  const boxes = await client.list();
  return boxes.find((box) => box.specialUse === "\\All")?.path ?? "INBOX";
}

type ImportRow = {
  message_key: string;
  status: "IMPORTED" | "DUPLICATE" | "FAILED";
  attempt_count: number;
};

async function loadImportLog(supabase: SupabaseClient, userId: string, keys: string[]) {
  if (keys.length === 0) return new Map<string, ImportRow>();

  const { data, error } = await supabase
    .from("banksalad_mail_imports")
    .select("message_key, status, attempt_count")
    .eq("user_id", userId)
    .in("message_key", keys);

  if (error) throw new Error(error.message);

  return new Map((data as ImportRow[]).map((row) => [row.message_key, row]));
}

async function saveImportLog(
  supabase: SupabaseClient,
  userId: string,
  outcome: MailImportOutcome,
  previous: ImportRow | undefined,
  batchId: string | null
) {
  const { error } = await supabase.from("banksalad_mail_imports").upsert(
    {
      user_id: userId,
      message_key: outcome.messageKey,
      received_at: outcome.receivedAt,
      subject: outcome.subject,
      attachment_filename: outcome.filename,
      status: outcome.status,
      batch_id: batchId,
      inserted_count: outcome.insertedCount ?? null,
      error_message: outcome.error ?? null,
      attempt_count: (previous?.attempt_count ?? 0) + 1,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,message_key" }
  );

  if (error) throw new Error(error.message);
}

export async function syncBanksaladFromGmail(
  supabase: SupabaseClient,
  { userId }: { userId: string }
): Promise<GmailSyncResult> {
  const user = process.env.GMAIL_USER?.trim();
  // 앱 비밀번호는 4자리씩 띄어서 보여주므로 공백을 제거한다
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) throw new GmailNotConfiguredError();

  const query = process.env.BANKSALAD_GMAIL_QUERY?.trim() || DEFAULT_QUERY;

  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
  });

  const outcomes: MailImportOutcome[] = [];
  let matchedMessages = 0;

  await client.connect();

  try {
    const lock = await client.getMailboxLock(await resolveAllMailPath(client));

    try {
      const uids = (await client.search({ gmraw: query }, { uid: true })) || [];
      matchedMessages = uids.length;

      // 최근 메일부터 처리
      const targetUids = [...uids].sort((a, b) => b - a).slice(0, MAX_MESSAGES_PER_RUN);
      if (targetUids.length === 0) {
        return { query, matchedMessages, outcomes };
      }

      const messages = await client.fetchAll(
        targetUids.join(","),
        { uid: true, envelope: true, bodyStructure: true, internalDate: true, emailId: true },
        { uid: true }
      );

      const candidates = messages.flatMap((message) =>
        findBanksaladAttachments(message.bodyStructure).map((attachment) => ({
          message,
          attachment,
          // Gmail 고유 메일 ID + 첨부 위치 (메일 하나에 첨부가 여러 개일 수 있음)
          messageKey: `${message.emailId ?? message.envelope?.messageId ?? message.uid}#${attachment.part}`,
        }))
      );

      const log = await loadImportLog(
        supabase,
        userId,
        candidates.map((candidate) => candidate.messageKey)
      );

      // 오래된 내보내기부터 적재해야 최신 재무현황 스냅샷이 마지막에 남는다
      candidates.sort((a, b) => a.message.uid - b.message.uid);

      for (const { message, attachment, messageKey } of candidates) {
        const previous = log.get(messageKey);
        const receivedAt = message.internalDate ? new Date(message.internalDate).toISOString() : null;
        const base = {
          messageKey,
          subject: message.envelope?.subject ?? null,
          receivedAt,
          filename: attachment.filename,
        };

        if (previous && previous.status !== "FAILED") {
          outcomes.push({ ...base, status: "SKIPPED" });
          continue;
        }

        let outcome: MailImportOutcome;
        let batchId: string | null = null;

        try {
          if (attachment.size > MAX_ATTACHMENT_BYTES) {
            throw new Error("첨부 파일이 너무 큽니다.");
          }

          const download = await client.download(String(message.uid), attachment.part, { uid: true });
          if (!download.content) {
            throw new Error("첨부 파일을 내려받지 못했습니다.");
          }

          const buffer = await readStream(download.content, MAX_ATTACHMENT_BYTES);
          const result = await ingestBanksaladFile(supabase, {
            userId,
            buffer,
            filename: attachment.filename,
            password: null,
          });

          batchId = result.batchId;
          outcome = { ...base, status: "IMPORTED", insertedCount: result.insertedCount };
        } catch (error) {
          if (error instanceof BanksaladDuplicateFileError) {
            outcome = { ...base, status: "DUPLICATE", insertedCount: 0 };
          } else {
            outcome = {
              ...base,
              status: "FAILED",
              error: error instanceof Error ? error.message : "처리 중 오류",
            };
          }
        }

        await saveImportLog(supabase, userId, outcome, previous, batchId);
        outcomes.push(outcome);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }

  return { query, matchedMessages, outcomes };
}
