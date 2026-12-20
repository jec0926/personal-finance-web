"use client";

import { useCallback, useEffect, useState } from "react";

type BatchSourceType = "BANK" | "CARD" | "BANKSALAD";

const BATCH_SOURCE_LABEL: Record<BatchSourceType, string> = {
  BANK: "은행",
  CARD: "카드",
  BANKSALAD: "뱅크샐러드",
};

type UploadBatch = {
  id: string;
  source_type: BatchSourceType;
  original_filename: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  parsed_count: number;
  inserted_count: number;
  duplicate_count: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
};

type MailImport = {
  id: string;
  received_at: string | null;
  subject: string | null;
  attachment_filename: string | null;
  status: "IMPORTED" | "DUPLICATE" | "FAILED";
  inserted_count: number | null;
  error_message: string | null;
  attempt_count: number;
  updated_at: string;
};

const MAIL_STATUS_LABEL: Record<MailImport["status"], string> = {
  IMPORTED: "적재완료",
  DUPLICATE: "이미 적재된 파일",
  FAILED: "실패 (다음 실행 때 재시도)",
};

type PageData = {
  batches: UploadBatch[];
  imports: MailImport[];
  configured: boolean;
};

async function fetchPageData(): Promise<PageData> {
  const [batchResponse, mailResponse] = await Promise.all([
    fetch("/api/finance/upload", { cache: "no-store" }),
    fetch("/api/finance/banksalad/sync", { cache: "no-store" }),
  ]);
  const [batchData, mailData] = await Promise.all([batchResponse.json(), mailResponse.json()]);

  if (!batchResponse.ok || !batchData.success) {
    throw new Error(batchData.error ?? "적재 이력을 불러오지 못했습니다.");
  }
  if (!mailResponse.ok || !mailData.success) {
    throw new Error(mailData.error ?? "Gmail 수집 이력을 불러오지 못했습니다.");
  }

  return {
    batches: batchData.batches ?? [],
    imports: mailData.imports ?? [],
    configured: Boolean(mailData.configured),
  };
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString("ko-KR") : "-";
}

export default function FinanceUploadPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      fetchPageData().then(setData, (err: unknown) =>
        setError(err instanceof Error ? err.message : "오류가 발생했습니다.")
      ),
    []
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  async function handleSync() {
    setSyncing(true);
    setError(null);
    setMessage(null);

    try {
      const response = await fetch("/api/finance/banksalad/sync", { method: "POST" });
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error ?? "Gmail에서 가져오지 못했습니다.");
      }

      const outcomes: { status: string; insertedCount?: number }[] = result.outcomes ?? [];
      const count = (status: string) => outcomes.filter((o) => o.status === status).length;
      const inserted = outcomes.reduce((sum, o) => sum + (o.insertedCount ?? 0), 0);

      setMessage(
        result.matchedMessages === 0
          ? "조건에 맞는 뱅크샐러드 메일이 없습니다."
          : [
              `메일 ${result.matchedMessages}통 확인`,
              `새로 적재 ${count("IMPORTED")}건 (신규 거래 ${inserted}건)`,
              `이미 처리 ${count("SKIPPED") + count("DUPLICATE")}건`,
              count("FAILED") > 0 ? `실패 ${count("FAILED")}건` : null,
            ]
              .filter(Boolean)
              .join(" · ")
      );

      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "오류가 발생했습니다.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 p-4 md:p-8">
      <div className="mx-auto max-w-6xl">
        <header>
          <p className="text-sm font-medium text-gray-500">생활금융</p>
          <h1 className="mt-1 text-3xl font-bold text-gray-900">데이터 수집</h1>
          <p className="mt-2 text-sm text-gray-500">
            뱅크샐러드 앱에서 내보내기를 하면 Gmail로 온 zip을 매일 자동으로 가져와
            거래내역과 자산 현황을 함께 등록합니다.
          </p>
        </header>

        {error && (
          <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="mt-5 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            {message}
          </div>
        )}

        <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Gmail 자동 수집</h2>
              <p className="mt-1 text-sm text-gray-500">
                매일 오전 9시경 실행됩니다. 기존 거래는 유지되고 새 거래만 추가되며,
                재무현황은 기준일 스냅샷으로 저장됩니다.
              </p>
              {data && !data.configured && (
                <p className="mt-2 text-sm font-medium text-amber-700">
                  Gmail 연동 설정(GMAIL_USER, GMAIL_APP_PASSWORD)이 아직 없습니다.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleSync}
              disabled={syncing || !data?.configured}
              className="rounded-xl bg-gray-900 px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
            >
              {syncing ? "가져오는 중..." : "지금 가져오기"}
            </button>
          </div>

          <div className="mt-5 overflow-x-auto">
            {!data ? (
              <p className="py-6 text-center text-gray-500">불러오는 중...</p>
            ) : data.imports.length === 0 ? (
              <p className="py-6 text-center text-gray-500">아직 가져온 메일이 없습니다.</p>
            ) : (
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-left text-gray-500">
                  <tr>
                    <th className="px-4 py-3">메일 수신</th>
                    <th className="px-4 py-3">첨부</th>
                    <th className="px-4 py-3 text-right">신규 거래</th>
                    <th className="px-4 py-3">상태</th>
                  </tr>
                </thead>
                <tbody>
                  {data.imports.map((row) => (
                    <tr key={row.id} className="border-t border-gray-100">
                      <td className="whitespace-nowrap px-4 py-3 text-gray-500">
                        {formatDate(row.received_at)}
                      </td>
                      <td className="px-4 py-3 font-medium text-gray-800">
                        {row.attachment_filename ?? "-"}
                        {row.error_message && (
                          <p className="mt-1 text-xs text-red-600">{row.error_message}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {row.inserted_count ?? "-"}
                      </td>
                      <td className="px-4 py-3">{MAIL_STATUS_LABEL[row.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section className="mt-8">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-xl font-semibold text-gray-900">적재 이력</h2>
              <p className="mt-1 text-sm text-gray-500">
                같은 파일은 fingerprint를 기준으로 중복 등록되지 않습니다.
              </p>
            </div>
            <a href="/finance/transactions" className="text-sm font-medium text-gray-700 underline">
              거래내역 보기
            </a>
          </div>

          <div className="mt-4 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            {!data ? (
              <div className="p-8 text-center text-gray-500">불러오는 중...</div>
            ) : data.batches.length === 0 ? (
              <div className="p-8 text-center text-gray-500">아직 적재된 파일이 없습니다.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-500">
                    <tr>
                      <th className="px-4 py-3">일시</th>
                      <th className="px-4 py-3">구분</th>
                      <th className="px-4 py-3">파일</th>
                      <th className="px-4 py-3 text-right">읽음</th>
                      <th className="px-4 py-3 text-right">신규</th>
                      <th className="px-4 py-3 text-right">중복</th>
                      <th className="px-4 py-3">상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.batches.map((batch) => (
                      <tr key={batch.id} className="border-t border-gray-100">
                        <td className="whitespace-nowrap px-4 py-3 text-gray-500">
                          {formatDate(batch.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          {BATCH_SOURCE_LABEL[batch.source_type] ?? batch.source_type}
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-800">
                          {batch.original_filename}
                          {batch.error_message && (
                            <p className="mt-1 text-xs text-red-600">{batch.error_message}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{batch.parsed_count}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{batch.inserted_count}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{batch.duplicate_count}</td>
                        <td className="px-4 py-3">
                          {batch.status === "COMPLETED"
                            ? "처리완료"
                            : batch.status === "FAILED"
                              ? "실패"
                              : "처리 중"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
