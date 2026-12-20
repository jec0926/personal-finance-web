#!/usr/bin/env node
/*
 * 업비트 보유 현황 수집기 (집 PC에서 실행)
 *
 * 업비트 Open API 키는 등록한 IP에서만 호출할 수 있어서 Vercel 서버가 아닌 이 PC에서 돌린다.
 * 1) GET /v1/accounts 로 잔고·평균 매수가 조회 (자산조회 권한만 있으면 됨)
 * 2) 공개 시세 /v1/ticker 로 현재가 조회
 * 3) Supabase invest_snapshots / invest_holdings 에 스냅샷 1건 저장
 *
 * 필요한 값 (.env.local, 저장소에 올라가지 않음):
 *   UPBIT_ACCESS_KEY, UPBIT_SECRET_KEY, SUPABASE_URL, SUPABASE_SECRET_KEY, ALLOWED_EMAIL
 *
 * 실행: npm run sync:upbit
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.upbit.com";

function loadEnv() {
  const env = { ...process.env };
  try {
    for (const line of readFileSync(join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && env[match[1]] === undefined) env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // .env.local이 없으면 환경변수만 사용
  }
  for (const key of ["UPBIT_ACCESS_KEY", "UPBIT_SECRET_KEY", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "ALLOWED_EMAIL"]) {
    if (!env[key]) throw new Error(`${key} 값이 없습니다. .env.local에 추가해주세요.`);
  }
  return env;
}

function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/* 업비트 인증 토큰 (JWT, HS512). 쿼리가 없는 요청이라 query_hash는 넣지 않는다. */
function upbitToken(accessKey, secretKey) {
  const header = base64url(JSON.stringify({ alg: "HS512", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ access_key: accessKey, nonce: randomUUID() }));
  const signature = createHmac("sha512", secretKey).update(`${header}.${payload}`).digest("base64")
    .replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${header}.${payload}.${signature}`;
}

async function getJson(url, headers = {}) {
  const response = await fetch(url, { headers: { accept: "application/json", ...headers } });
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      message = JSON.parse(text)?.error?.message ?? text;
    } catch {
      // 그대로 사용
    }
    throw new Error(`업비트 ${new URL(url).pathname} 실패 (${response.status}): ${message}`);
  }
  return JSON.parse(text);
}

async function main() {
  const env = loadEnv();

  const accounts = await getJson(`${API}/v1/accounts`, {
    authorization: `Bearer ${upbitToken(env.UPBIT_ACCESS_KEY, env.UPBIT_SECRET_KEY)}`,
  });

  const krw = accounts.find((row) => row.currency === "KRW");
  const cashBalance = krw ? Number(krw.balance) + Number(krw.locked) : 0;
  const coins = accounts
    .filter((row) => row.currency !== "KRW")
    .map((row) => ({
      symbol: row.currency,
      quantity: Number(row.balance) + Number(row.locked),
      avgBuyPrice: Number(row.avg_buy_price),
      market: `${row.unit_currency || "KRW"}-${row.currency}`,
    }))
    .filter((row) => row.quantity > 0);

  // 원화 마켓 목록 (한글 이름) → 현재가
  const markets = await getJson(`${API}/v1/market/all?isDetails=false`);
  const marketInfo = new Map(markets.map((row) => [row.market, row.korean_name]));
  const tradable = coins.filter((row) => row.market.startsWith("KRW-") && marketInfo.has(row.market));
  const prices = new Map();
  for (let index = 0; index < tradable.length; index += 50) {
    const chunk = tradable.slice(index, index + 50).map((row) => row.market);
    const tickers = await getJson(`${API}/v1/ticker?markets=${encodeURIComponent(chunk.join(","))}`);
    for (const ticker of tickers) prices.set(ticker.market, Number(ticker.trade_price));
  }

  const holdings = coins.map((row) => {
    const price = prices.get(row.market) ?? null;
    return {
      symbol: row.symbol,
      name: marketInfo.get(row.market) ?? row.symbol,
      quantity: row.quantity,
      avg_buy_price: row.avgBuyPrice,
      current_price: price,
      principal: Math.round(row.quantity * row.avgBuyPrice),
      valuation: price === null ? null : Math.round(row.quantity * price),
    };
  });

  const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const { data: user, error: userError } = await supabase
    .from("app_users")
    .select("id")
    .eq("email", env.ALLOWED_EMAIL.trim().toLowerCase())
    .single();
  if (userError || !user) throw new Error(`사용자를 찾지 못했습니다: ${userError?.message ?? ""}`);

  const totalPrincipal = holdings.reduce((sum, row) => sum + row.principal, 0);
  const totalValuation = holdings.reduce((sum, row) => sum + (row.valuation ?? 0), 0);

  const { data: snapshot, error: snapshotError } = await supabase
    .from("invest_snapshots")
    .insert({
      user_id: user.id,
      broker: "UPBIT",
      cash_balance: Math.round(cashBalance),
      total_principal: totalPrincipal,
      total_valuation: totalValuation,
    })
    .select("id")
    .single();
  if (snapshotError) throw new Error(snapshotError.message);

  if (holdings.length) {
    const { error } = await supabase
      .from("invest_holdings")
      .insert(holdings.map((row) => ({ ...row, snapshot_id: snapshot.id, user_id: user.id })));
    if (error) throw new Error(error.message);
  }

  const returnRate = totalPrincipal > 0 ? ((totalValuation - totalPrincipal) / totalPrincipal) * 100 : 0;
  console.log(
    `업비트 수집 완료: 코인 ${holdings.length}종 · 원금 ${totalPrincipal.toLocaleString("ko-KR")}원 · ` +
      `평가금 ${totalValuation.toLocaleString("ko-KR")}원 (${returnRate.toFixed(2)}%) · 예수금 ${Math.round(cashBalance).toLocaleString("ko-KR")}원`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
