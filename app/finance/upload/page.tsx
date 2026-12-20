"use client";

import {
  FormEvent,
  useEffect,
  useState,
} from "react";

type SourceType =
  | "BANK"
  | "CARD";

type BatchSourceType =
  | SourceType
  | "BANKSALAD";

const BATCH_SOURCE_LABEL: Record<
  BatchSourceType,
  string
> = {
  BANK: "은행",
  CARD: "카드",
  BANKSALAD: "뱅크샐러드",
};

type UploadBatch = {
  id: string;

  source_type: BatchSourceType;

  original_filename: string;

  status:
    | "PROCESSING"
    | "COMPLETED"
    | "FAILED";

  parsed_count: number;
  inserted_count: number;
  duplicate_count: number;

  error_message:
    | string
    | null;

  created_at: string;

  completed_at:
    | string
    | null;
};

export default function FinanceUploadPage() {
  const [
    banksaladFile,
    setBanksaladFile,
  ] =
    useState<File | null>(
      null
    );

  const [
    banksaladPassword,
    setBanksaladPassword,
  ] =
    useState("");

  const [
    banksaladUploading,
    setBanksaladUploading,
  ] =
    useState(false);

  const [
    batches,
    setBatches,
  ] =
    useState<
      UploadBatch[]
    >([]);

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    error,
    setError,
  ] =
    useState<
      string | null
    >(null);

  const [
    message,
    setMessage,
  ] =
    useState<
      string | null
    >(null);

  async function loadBatches() {
    setLoading(true);

    try {
      const response =
        await fetch(
          "/api/finance/upload",
          {
            cache:
              "no-store",
          }
        );

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.error ??
            "업로드 이력을 불러오지 못했습니다."
        );
      }

      setBatches(
        data.batches ?? []
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "오류가 발생했습니다."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBatches();
  }, []);

  async function handleBanksaladSubmit(
    event: FormEvent
  ) {
    event.preventDefault();

    if (!banksaladFile) {
      setError(
        "뱅크샐러드 zip 또는 xlsx 파일을 선택해주세요."
      );
      return;
    }

    setBanksaladUploading(true);
    setError(null);
    setMessage(null);

    try {
      const formData =
        new FormData();

      formData.append(
        "file",
        banksaladFile
      );
      formData.append(
        "password",
        banksaladPassword
      );

      const response =
        await fetch(
          "/api/finance/banksalad",
          {
            method: "POST",
            body: formData,
          }
        );

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.error ??
            "업로드에 실패했습니다."
        );
      }

      const won = (
        value: number
      ) =>
        `${Math.round(
          value
        ).toLocaleString(
          "ko-KR"
        )}원`;

      setMessage(
        [
          `${data.filename} 처리 완료`,
          `거래 ${data.parsedCount}건 중 신규 ${data.insertedCount}건 · 기존 ${data.duplicateCount}건`,
          `검토 필요 ${data.reviewRequiredCount}건`,
          `${data.snapshot.asOfDate} 기준 순자산 ${won(
            data.snapshot.netWorth
          )}`,
        ].join(" · ")
      );

      setBanksaladFile(null);
      setBanksaladPassword("");

      await loadBatches();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "업로드 중 오류가 발생했습니다."
      );
    } finally {
      setBanksaladUploading(false);
    }
  }

  function formatDate(
    value: string
  ) {
    return new Date(
      value
    ).toLocaleString(
      "ko-KR"
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 p-4 md:p-8">
      <div className="mx-auto max-w-6xl">
        <header>
          <p className="text-sm font-medium text-gray-500">
            생활금융
          </p>

          <h1 className="mt-1 text-3xl font-bold text-gray-900">
            데이터 업로드
          </h1>

          <p className="mt-2 text-sm text-gray-500">
            뱅크샐러드 내보내기 파일로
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
          <h2 className="text-lg font-semibold text-gray-900">
            뱅크샐러드 내보내기 등록
          </h2>

          <p className="mt-1 text-sm text-gray-500">
            이메일로 받은 zip을 그대로
            올리면 됩니다. 기존 거래는
            유지되고 새 거래만 추가되며,
            재무현황은 기준일 스냅샷으로
            저장됩니다.
          </p>

          <form
            onSubmit={
              handleBanksaladSubmit
            }
            className="mt-6 grid gap-5 md:grid-cols-2"
          >
            <label>
              <span className="text-sm font-medium text-gray-700">
                ZIP / XLSX
              </span>

              <input
                type="file"
                accept=".zip,.xlsx"
                onChange={(
                  event
                ) => {
                  setBanksaladFile(
                    event.target
                      .files?.[0] ??
                      null
                  );
                }}
                className="mt-2 block w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm"
              />
            </label>

            <label>
              <span className="text-sm font-medium text-gray-700">
                zip 비밀번호
              </span>

              <input
                type="password"
                autoComplete="off"
                value={
                  banksaladPassword
                }
                onChange={(
                  event
                ) =>
                  setBanksaladPassword(
                    event.target
                      .value
                  )
                }
                placeholder="비우면 서버에 저장된 비밀번호 사용"
                className="mt-2 w-full rounded-xl border border-gray-300 px-4 py-3"
              />
            </label>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={
                  banksaladUploading
                }
                className="rounded-xl bg-gray-900 px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
              >
                {banksaladUploading
                  ? "처리 중..."
                  : "뱅크샐러드 파일 등록"}
              </button>
            </div>
          </form>
        </section>

        <section className="mt-8">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-xl font-semibold text-gray-900">
                최근 업로드
              </h2>

              <p className="mt-1 text-sm text-gray-500">
                동일 파일은
                fingerprint를 기준으로
                중복 등록되지 않습니다.
              </p>
            </div>

            <a
              href="/finance/transactions"
              className="text-sm font-medium text-gray-700 underline"
            >
              거래내역 보기
            </a>
          </div>

          <div className="mt-4 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            {loading ? (
              <div className="p-8 text-center text-gray-500">
                불러오는 중...
              </div>
            ) : batches.length ===
              0 ? (
              <div className="p-8 text-center text-gray-500">
                아직 업로드한
                파일이 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-50 text-left text-gray-500">
                    <tr>
                      <th className="px-4 py-3">
                        일시
                      </th>

                      <th className="px-4 py-3">
                        구분
                      </th>

                      <th className="px-4 py-3">
                        파일
                      </th>

                      <th className="px-4 py-3 text-right">
                        읽음
                      </th>

                      <th className="px-4 py-3 text-right">
                        신규
                      </th>

                      <th className="px-4 py-3 text-right">
                        중복
                      </th>

                      <th className="px-4 py-3">
                        상태
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {batches.map(
                      (batch) => (
                        <tr
                          key={
                            batch.id
                          }
                          className="border-t border-gray-100"
                        >
                          <td className="whitespace-nowrap px-4 py-3 text-gray-500">
                            {formatDate(
                              batch.created_at
                            )}
                          </td>

                          <td className="px-4 py-3">
                            {BATCH_SOURCE_LABEL[
                              batch.source_type
                            ] ??
                              batch.source_type}
                          </td>

                          <td className="px-4 py-3 font-medium text-gray-800">
                            {
                              batch.original_filename
                            }

                            {batch.error_message && (
                              <p className="mt-1 text-xs text-red-600">
                                {
                                  batch.error_message
                                }
                              </p>
                            )}
                          </td>

                          <td className="px-4 py-3 text-right tabular-nums">
                            {
                              batch.parsed_count
                            }
                          </td>

                          <td className="px-4 py-3 text-right tabular-nums">
                            {
                              batch.inserted_count
                            }
                          </td>

                          <td className="px-4 py-3 text-right tabular-nums">
                            {
                              batch.duplicate_count
                            }
                          </td>

                          <td className="px-4 py-3">
                            {batch.status ===
                            "COMPLETED"
                              ? "처리완료"
                              : batch.status ===
                                  "FAILED"
                                ? "실패"
                                : "처리 중"}
                          </td>
                        </tr>
                      )
                    )}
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