"use client";

import { usePathname } from "next/navigation";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { getChatView } from "@/lib/ai/chat-view";

type Message = { role: "user" | "assistant"; content: string; error?: boolean };

const STORAGE_KEY = "pf_chat_messages";

const SUGGESTIONS: { prefix: string; items: string[] }[] = [
  { prefix: "/invest/portfolio", items: ["지금 포트폴리오 비중을 평가해줘", "목표 비중에 맞추려면 무엇부터 옮겨야 해?", "코인 비중이 적당한 수준이야?"] },
  { prefix: "/report", items: ["저축 목표까지 얼마나 부족해?", "변동비는 어디서 줄이면 좋을까?", "이번 달 할 일 3가지만 알려줘"] },
  { prefix: "/plan/simulation", items: ["시나리오끼리 차이를 설명해줘", "5년 뒤 금융 순자산을 비교해줘", "저축률 목표를 달성하려면 뭘 바꿔야 해?"] },
  { prefix: "/", items: ["올해 생활 손익 흐름을 요약해줘", "현금 잉여가 줄어든 달은 왜 그래?", "투자 수익률은 어떻게 보면 돼?"] },
];

const PAGE_NAMES: { prefix: string; name: string }[] = [
  { prefix: "/report", name: "리포트" },
  { prefix: "/plan/simulation", name: "재무 시뮬레이션" },
  { prefix: "/plan/model", name: "월별 계획표" },
  { prefix: "/invest/portfolio", name: "종합 포트폴리오" },
  { prefix: "/finance/transactions", name: "거래내역" },
  { prefix: "/finance/close", name: "월마감" },
  { prefix: "/finance/review", name: "거래 검토" },
  { prefix: "/finance", name: "내 돈 관리" },
];

function pageName(pathname: string) {
  if (pathname === "/") return "대시보드";
  return PAGE_NAMES.find((row) => pathname.startsWith(row.prefix))?.name ?? "현재 화면";
}

function suggestionsFor(pathname: string) {
  if (pathname === "/") return SUGGESTIONS.find((row) => row.prefix === "/")!.items;
  return (
    SUGGESTIONS.find((row) => row.prefix !== "/" && pathname.startsWith(row.prefix))?.items ?? [
      "지금 내 재무 상태를 요약해줘",
      "저축 목표 대비 어디쯤이야?",
    ]
  );
}

function loadMessages(): Message[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((row) => !row.error).slice(-40) : [];
  } catch {
    return [];
  }
}

/* **굵게**, 목록(-, 1.)만 지원하는 작은 렌더러 */
function renderInline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={index}>{part.slice(2, -2)}</strong> : part
  );
}

function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, index) => <li key={index}>{renderInline(item)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={blocks.length} className="ml-5 list-decimal space-y-1">{items}</ol>
      ) : (
        <ul key={blocks.length} className="ml-5 list-disc space-y-1">{items}</ul>
      )
    );
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(
      <p key={blocks.length} className={heading ? "font-semibold text-gray-950" : undefined}>
        {renderInline(heading ? heading[1] : line)}
      </p>
    );
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

export function ChatPanel() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>(loadMessages);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-40)));
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  // 열려 있을 때 본문이 패널에 가리지 않도록 오른쪽 여백을 준다
  useEffect(() => {
    document.body.classList.toggle("chat-open", open);
    return () => document.body.classList.remove("chat-open");
  }, [open]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;

    const history: Message[] = [...messages.filter((row) => !row.error), { role: "user", content: question }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const year = new URLSearchParams(window.location.search).get("year");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history.slice(-20),
          page: { pathname, year: year ? Number(year) : null, ...getChatView() },
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const json = await response.json().catch(() => null);
        throw new Error(json?.error ?? `오류가 발생했습니다 (HTTP ${response.status}).`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let answer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        setMessages([...history, { role: "assistant", content: answer }]);
      }
      if (!answer.trim()) throw new Error("빈 답변이 왔어요. 다시 시도해 주세요.");
    } catch (error) {
      if (controller.signal.aborted) {
        setMessages((rows) => rows.filter((row, index) => !(index === rows.length - 1 && !row.content)));
      } else {
        const message = error instanceof Error ? error.message : "오류가 발생했습니다.";
        setMessages([...history, { role: "assistant", content: message, error: true }]);
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(input);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(input);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-gray-950 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-gray-800"
        aria-label="AI 재무 코치 열기"
      >
        <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
        AI에게 묻기
      </button>
    );
  }

  return (
    <aside
      className="fixed inset-0 z-50 flex flex-col bg-white lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[400px] lg:border-l lg:border-gray-200 lg:shadow-xl"
      aria-label="AI 재무 코치"
    >
      <header className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-gray-950">AI 재무 코치</p>
          <p className="text-xs text-gray-500">
            지금 보는 화면: <span className="font-medium text-gray-700">{pageName(pathname)}</span> 기준으로 답해요
          </p>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-gray-100"
              onClick={() => {
                abortRef.current?.abort();
                setMessages([]);
              }}
            >
              새 대화
            </button>
          )}
          <button
            type="button"
            className="rounded-md px-2 py-1 text-lg leading-none text-gray-500 hover:bg-gray-100"
            onClick={() => setOpen(false)}
            aria-label="닫기"
          >
            ×
          </button>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm leading-6">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-gray-600">
              보고 있는 화면의 숫자를 바탕으로 같이 이야기해요. 궁금한 걸 물어보거나 아래에서 골라 보세요.
            </p>
            <div className="flex flex-col gap-2">
              {suggestionsFor(pathname).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => void send(item)}
                  className="rounded-lg border border-gray-200 px-3 py-2 text-left text-gray-700 hover:border-gray-300 hover:bg-gray-50"
                >
                  {item}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-400">
              집계 숫자만 Google Gemini로 보내요. 거래처·계좌 이름과 개별 거래는 보내지 않아요.
            </p>
          </div>
        )}

        {messages.map((message, index) =>
          message.role === "user" ? (
            <div key={index} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-gray-950 px-3 py-2 text-white">
                {message.content}
              </div>
            </div>
          ) : (
            <div
              key={index}
              className={`max-w-[95%] rounded-2xl rounded-bl-sm px-3 py-2 ${
                message.error ? "bg-red-50 text-red-700" : "bg-gray-100 text-gray-800"
              }`}
            >
              {message.content ? (
                message.error ? message.content : <Markdown text={message.content} />
              ) : (
                <span className="text-gray-400">생각하는 중…</span>
              )}
            </div>
          )
        )}
      </div>

      <form onSubmit={onSubmit} className="border-t border-gray-100 p-3">
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={2000}
            placeholder="예: 변동비를 월 20만원 줄이면 저축률이 몇 %가 돼?"
            className="finance-control min-h-[44px] flex-1 resize-none"
          />
          {busy ? (
            <button type="button" className="finance-secondary" onClick={() => abortRef.current?.abort()}>
              멈춤
            </button>
          ) : (
            <button type="submit" className="finance-primary" disabled={!input.trim()}>
              보내기
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
