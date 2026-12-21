import "server-only";

/*
 * Gemini 대화 호출 (스트리밍)
 *
 * 환경변수
 *   GEMINI_API_KEY    : Google AI Studio에서 발급
 *   GEMINI_CHAT_MODEL : (선택) 기본 gemini-flash-latest
 *
 * 무료 등급은 Google이 입력을 제품 개선에 쓸 수 있으므로
 * 호출하는 쪽에서 집계 숫자만 보낸다 (거래처·계좌명·개별 거래 제외).
 */

const DEFAULT_CHAT_MODEL = "gemini-flash-latest";
const FALLBACK_CHAT_MODEL = "gemini-flash-lite-latest";

export type ChatTurn = { role: "user" | "model"; text: string };

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

export function chatModel() {
  return process.env.GEMINI_CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL;
}

/* Gemini SSE 응답을 텍스트 조각 스트림으로 바꾼다 */
export async function streamGeminiChat({
  system,
  turns,
  maxOutputTokens = 1500,
  signal,
}: {
  system: string;
  turns: ChatTurn[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY가 설정되지 않았습니다.");

  const call = (model: string, withThinkingOff: boolean) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] })),
          generationConfig: {
            maxOutputTokens,
            temperature: 0.4,
            // 생각(thinking) 단계를 끄면 첫 글자가 훨씬 빨리 온다
            ...(withThinkingOff ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
        signal,
      }
    );

  const errorMessage = async (res: Response) => {
    const json = await res.json().catch(() => null);
    return String(json?.error?.message ?? `HTTP ${res.status}`);
  };

  const primary = chatModel();
  let model = primary;
  let response = await call(model, true);

  if (response.status === 400) {
    // 모델이 thinkingBudget 0을 받지 않으면 설정 없이 다시 요청한다
    const message = await errorMessage(response);
    console.warn(`[chat] gemini 400 model=${model}: ${message.slice(0, 300)}`);
    if (!/thinking/i.test(message)) throw new Error(`Gemini 호출 실패: ${message}`);
    response = await call(model, false);
  }

  if ((response.status === 429 || response.status >= 500) && primary !== FALLBACK_CHAT_MODEL) {
    // 과부하·한도 초과면 가벼운 모델로 한 번 더 시도한다
    const message = await errorMessage(response);
    console.warn(`[chat] gemini ${response.status} model=${model}, fallback to ${FALLBACK_CHAT_MODEL}: ${message.slice(0, 300)}`);
    model = FALLBACK_CHAT_MODEL;
    response = await call(model, true);
  }

  if (!response.ok || !response.body) {
    const message = await errorMessage(response);
    console.error(`[chat] gemini failed ${response.status} model=${model}: ${message.slice(0, 300)}`);
    throw new Error(`Gemini 호출 실패: ${message}`);
  }
  if (model !== primary) console.log(`[chat] answered by fallback model ${model}`);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        let emitted = false;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const json = JSON.parse(payload);
            const text = (json?.candidates?.[0]?.content?.parts ?? [])
              .map((part: { text?: string }) => part.text ?? "")
              .join("");
            if (text) {
              controller.enqueue(encoder.encode(text));
              emitted = true;
            }
          } catch {
            // 잘린 줄은 무시한다
          }
        }
        if (emitted) return;
      }
    },
    cancel() {
      reader.cancel().catch(() => undefined);
    },
  });
}
