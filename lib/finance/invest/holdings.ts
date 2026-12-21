import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/*
 * API 연동 투자 보유 현황 (업비트, 한국투자증권 등 로컬 수집기가 올린 스냅샷)
 *  - 최신 스냅샷의 종목별 보유 수량·평균 매수가·현재가·수익률
 *  - 날짜별 마지막 스냅샷으로 원금·평가금 추이
 */

export type HoldingAssetType = "STOCK" | "ETF" | "BOND" | "CRYPTO" | "FUND" | "OTHER";

export type Holding = {
  symbol: string;
  assetType: HoldingAssetType;
  name: string;
  quantity: number;
  avgBuyPrice: number;
  currentPrice: number | null;
  principal: number;
  valuation: number | null;
  returnRate: number | null; // %
};

export type BrokerPosition = {
  broker: "UPBIT" | "SHINHAN" | "KIS";
  capturedAt: string;
  cash: number;
  principal: number;
  valuation: number;
  returnRate: number | null;
  holdings: Holding[];
};

export type InvestHistoryPoint = { date: string; principal: number; valuation: number; cash: number };

const BROKER_LABEL = { UPBIT: "업비트", SHINHAN: "신한투자증권", KIS: "한국투자증권" } as const;

export function brokerLabel(broker: BrokerPosition["broker"]) {
  return BROKER_LABEL[broker];
}

export async function loadBrokerPositions(
  supabase: SupabaseClient,
  userId: string
): Promise<{ positions: BrokerPosition[]; history: InvestHistoryPoint[] }> {
  const since = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
  const { data: snapshots, error } = await supabase
    .from("invest_snapshots")
    .select("id, broker, captured_at, cash_balance, total_principal, total_valuation")
    .eq("user_id", userId)
    .gte("captured_at", since)
    .order("captured_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(error.message);
  if (!snapshots?.length) return { positions: [], history: [] };

  // 브로커별 최신 스냅샷
  const latest = new Map<string, (typeof snapshots)[number]>();
  for (const row of snapshots) latest.set(row.broker, row);

  const positions: BrokerPosition[] = [];
  for (const snapshot of latest.values()) {
    const { data: rows, error: holdingError } = await supabase
      .from("invest_holdings")
      .select("symbol, name, asset_type, quantity, avg_buy_price, current_price, principal, valuation")
      .eq("snapshot_id", snapshot.id);
    if (holdingError) throw new Error(holdingError.message);

    const holdings = (rows ?? [])
      .map((row) => {
        const principal = Number(row.principal);
        const valuation = row.valuation === null ? null : Number(row.valuation);
        return {
          symbol: row.symbol as string,
          assetType: ((row.asset_type as HoldingAssetType | null) ??
            (snapshot.broker === "UPBIT" ? "CRYPTO" : "STOCK")) as HoldingAssetType,
          name: (row.name as string | null) ?? (row.symbol as string),
          quantity: Number(row.quantity),
          avgBuyPrice: Number(row.avg_buy_price),
          currentPrice: row.current_price === null ? null : Number(row.current_price),
          principal,
          valuation,
          returnRate: valuation !== null && principal > 0 ? ((valuation - principal) / principal) * 100 : null,
        };
      })
      .sort((a, b) => (b.valuation ?? 0) - (a.valuation ?? 0));

    const principal = Number(snapshot.total_principal);
    const valuation = Number(snapshot.total_valuation);
    positions.push({
      broker: snapshot.broker,
      capturedAt: snapshot.captured_at,
      cash: Number(snapshot.cash_balance),
      principal,
      valuation,
      returnRate: principal > 0 ? ((valuation - principal) / principal) * 100 : null,
      holdings,
    });
  }

  // 날짜(KST)별 브로커 마지막 스냅샷을 더해 추이로
  const byDay = new Map<string, Map<string, (typeof snapshots)[number]>>();
  for (const row of snapshots) {
    const day = new Date(new Date(row.captured_at).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const brokers = byDay.get(day) ?? new Map();
    brokers.set(row.broker, row);
    byDay.set(day, brokers);
  }
  const history = [...byDay.entries()].map(([date, brokers]) => {
    const rows = [...brokers.values()];
    return {
      date,
      principal: rows.reduce((sum, row) => sum + Number(row.total_principal), 0),
      valuation: rows.reduce((sum, row) => sum + Number(row.total_valuation), 0),
      cash: rows.reduce((sum, row) => sum + Number(row.cash_balance), 0),
    };
  });

  return { positions, history };
}
