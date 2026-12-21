import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buildFinanceReport } from "../report/build-report";
import { brokerLabel, type HoldingAssetType, loadBrokerPositions } from "./holdings";
import { ASSET_CLASS_META, ASSET_CLASSES, type AssetClass } from "./portfolio-meta";

export { ASSET_CLASS_META, ASSET_CLASSES, type AssetClass };

/*
 * =========================================================
 * 종합 포트폴리오 (여유 현금 · 적금 · 주식 · 코인)
 *
 * - 뱅크샐러드 재무현황 스냅샷: 입출금·전자금융·현금 → 현금, 저축성 → 적금·예금, 투자성 → 주식
 * - 로컬 수집기 스냅샷(업비트·한국투자증권 등): 종목은 유형대로, 예수금은 현금
 * - 차량 등 동산과 보험은 운용 대상이 아니므로 제외하고 따로 보여준다
 * =========================================================
 */

const TYPE_LABEL: Record<HoldingAssetType, string> = {
  STOCK: "주식",
  ETF: "ETF",
  BOND: "채권",
  CRYPTO: "코인",
  FUND: "펀드",
  OTHER: "기타",
};

export type PortfolioItem = {
  name: string;
  symbol: string | null;
  source: string; // 뱅크샐러드 / 업비트 / 한국투자증권
  type: string | null; // 주식·ETF·채권 등
  amount: number; // 평가금
  principal: number | null; // 매수 원금 (알 수 없으면 null)
  returnRate: number | null; // %
};

export type PortfolioClass = {
  key: AssetClass;
  label: string;
  color: string;
  help: string;
  amount: number;
  principal: number | null;
  returnRate: number | null;
  weight: number; // 0~1
  targetPct: number | null; // 0~100
  rebalance: number | null; // 목표 비중까지 더 넣을(+) / 뺄(−) 금액
  items: PortfolioItem[];
};

export type PortfolioSource = { label: string; asOf: string; kind: "BANKSALAD" | "BROKER" };

export type Portfolio = {
  total: number;
  invested: { principal: number; valuation: number; returnRate: number | null };
  classes: PortfolioClass[];
  hasTargets: boolean;
  excluded: { label: string; amount: number }[];
  sources: PortfolioSource[];
};

const BANKSALAD_CLASS: Record<string, AssetClass> = {
  자유입출금: "CASH",
  전자금융: "CASH",
  현금: "CASH",
  저축성: "SAVINGS",
  투자성: "STOCK",
};

export async function loadPortfolioTargets(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from("portfolio_targets")
    .select("asset_class, target_pct")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const targets = new Map<AssetClass, number>();
  for (const row of data ?? []) targets.set(row.asset_class as AssetClass, Number(row.target_pct));
  return targets;
}

export async function buildPortfolio(supabase: SupabaseClient, userId: string): Promise<Portfolio> {
  const [report, { positions }, targets] = await Promise.all([
    buildFinanceReport(supabase, userId),
    loadBrokerPositions(supabase, userId),
    loadPortfolioTargets(supabase, userId),
  ]);

  const items = new Map<AssetClass, PortfolioItem[]>(ASSET_CLASSES.map((key) => [key, []]));
  const excluded: { label: string; amount: number }[] = [];

  // 1) 뱅크샐러드 재무현황 (투자성은 상세 내역이 있으면 상세로 대체)
  const brokerLabels = new Set<string>(positions.map((position) => brokerLabel(position.broker)));
  const bankInvestments = report.investments.filter((row) => !brokerLabels.has(row.institution ?? ""));
  const bankInvestValuation = bankInvestments.reduce((sum, row) => sum + row.valuation, 0);

  for (const group of report.assetGroups) {
    const assetClass = BANKSALAD_CLASS[group.label];
    if (!assetClass) {
      if (group.amount > 0) excluded.push({ label: group.label, amount: group.amount });
      continue;
    }
    if (assetClass === "STOCK" && bankInvestments.length) {
      for (const row of bankInvestments) {
        if (row.valuation <= 0 && row.principal <= 0) continue;
        items.get("STOCK")!.push({
          name: row.productName,
          symbol: null,
          source: row.institution ?? "뱅크샐러드",
          type: null,
          amount: row.valuation,
          principal: row.principal || null,
          returnRate: row.returnRate,
        });
      }
      const remainder = group.amount - bankInvestValuation;
      if (remainder >= 1000) {
        items.get("STOCK")!.push({ name: "기타 증권 계좌 잔액", symbol: null, source: "뱅크샐러드", type: null, amount: remainder, principal: null, returnRate: null });
      }
      continue;
    }
    for (const item of group.items) {
      if (item.amount < 1000) continue; // 몇 원 남은 계좌는 생략
      items.get(assetClass)!.push({
        name: item.name,
        symbol: null,
        source: "뱅크샐러드",
        type: assetClass === "CASH" ? group.label : null,
        amount: item.amount,
        principal: assetClass === "SAVINGS" ? item.amount : null,
        returnRate: null,
      });
    }
  }

  // 2) 로컬 수집기 (업비트·한국투자증권 등)
  for (const position of positions) {
    const source = brokerLabel(position.broker);
    if (position.cash >= 1000) {
      items.get("CASH")!.push({ name: `${source} 예수금`, symbol: null, source, type: "예수금", amount: position.cash, principal: null, returnRate: null });
    }
    for (const holding of position.holdings) {
      const assetClass: AssetClass = holding.assetType === "CRYPTO" ? "CRYPTO" : "STOCK";
      items.get(assetClass)!.push({
        name: holding.name,
        symbol: holding.symbol,
        source,
        type: TYPE_LABEL[holding.assetType],
        amount: holding.valuation ?? 0,
        principal: holding.principal,
        returnRate: holding.returnRate,
      });
    }
  }

  const total = [...items.values()].flat().reduce((sum, item) => sum + item.amount, 0);
  const hasTargets = targets.size > 0;

  const classes: PortfolioClass[] = ASSET_CLASSES.map((key) => {
    const rows = items.get(key)!.sort((a, b) => b.amount - a.amount);
    const amount = rows.reduce((sum, item) => sum + item.amount, 0);
    const withPrincipal = rows.filter((item) => item.principal !== null && (key === "STOCK" || key === "CRYPTO"));
    const principal = withPrincipal.length ? withPrincipal.reduce((sum, item) => sum + (item.principal ?? 0), 0) : null;
    const valuationOfPrincipal = withPrincipal.reduce((sum, item) => sum + item.amount, 0);
    const targetPct = hasTargets ? targets.get(key) ?? 0 : null;
    return {
      key,
      ...ASSET_CLASS_META[key],
      amount,
      principal,
      returnRate: principal ? ((valuationOfPrincipal - principal) / principal) * 100 : null,
      weight: total > 0 ? amount / total : 0,
      targetPct,
      rebalance: targetPct === null ? null : (total * targetPct) / 100 - amount,
      items: rows,
    };
  });

  const investedRows = [...items.get("STOCK")!, ...items.get("CRYPTO")!].filter((item) => item.principal !== null);
  const investedPrincipal = investedRows.reduce((sum, item) => sum + (item.principal ?? 0), 0);
  const investedValuation = investedRows.reduce((sum, item) => sum + item.amount, 0);

  const sources: PortfolioSource[] = [];
  if (report.snapshot) sources.push({ label: "뱅크샐러드", asOf: report.snapshot.asOfDate, kind: "BANKSALAD" });
  for (const position of positions) sources.push({ label: brokerLabel(position.broker), asOf: position.capturedAt, kind: "BROKER" });

  return {
    total,
    invested: {
      principal: investedPrincipal,
      valuation: investedValuation,
      returnRate: investedPrincipal > 0 ? ((investedValuation - investedPrincipal) / investedPrincipal) * 100 : null,
    },
    classes,
    hasTargets,
    excluded: excluded.sort((a, b) => b.amount - a.amount),
    sources,
  };
}
