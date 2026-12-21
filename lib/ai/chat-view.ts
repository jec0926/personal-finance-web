"use client";

/*
 * 화면이 챗봇에 넘기는 '지금 보고 있는 상태' (저장 전 편집값 등)
 * 숫자 파라미터만 넣는다. 서버가 다시 검증한다.
 */
type ChatView = { scenarios?: { name: string; params: Record<string, number> }[] };

let current: ChatView = {};

export function setChatView(view: ChatView) {
  current = view;
}

export function getChatView(): ChatView {
  return current;
}
