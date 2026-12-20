import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { addMonths } from "./simulate";

/*
 * 비용 구성 상세
 *
 * KPI 기준 기간(최근 마감 3개월)의 영업비용을 계정 → 거래처 단위로 펼친다.
 * 시뮬레이션의 고정비·변동비 숫자가 무엇으로 이뤄졌는지 보고 목표를 잡는 용도.
 */

const TOP_ITEMS_PER_ACCOUNT = 8;

export type CostBehavior = "FIXED" | "VARIABLE" | "RECOVERY";

export type CostItem = {
  name: string;
  category: string | null;
  byMonth: number[];
  average: number;
  count: number;
};

export type CostAccount = {
  code: string;
  name: string;
  behavior: CostBehavior;
  byMonth: number[];
  average: number;
  count: number;
  items: CostItem[];
  otherItemCount: number;
};

export type CostBreakdown = {
  months: string[];
  accounts: CostAccount[];
};

type AccountRow = { code: string; name_ko: string; cost_behavior: string | null; is_contra: boolean | null; sort_order: number };
type TxRow = {
  transaction_date: string;
  pnl_account_code: string;
  counterparty: string | null;
  description: string | null;
  category_l2: string | null;
  amount: number | string;
};

export async function buildCostBreakdown(
  supabase: SupabaseClient,
  userId: string,
  months: string[]
): Promise<CostBreakdown> {
  if (!months.length) return { months, accounts: [] };

  const accountResult = await supabase
    .from("pnl_accounts")
    .select("code, name_ko, cost_behavior, is_contra, sort_order")
    .eq("section", "OPEX")
    .order("sort_order");
  if (accountResult.error) throw new Error(accountResult.error.message);

  const accountMeta = new Map((accountResult.data as AccountRow[]).map((row) => [row.code, row]));

  const sorted = [...months].sort();
  const txResult = await supabase
    .from("transactions")
    .select("transaction_date, pnl_account_code, counterparty, description, category_l2, amount")
    .eq("user_id", userId)
    .eq("include_in_ledger", true)
    .in("pnl_account_code", [...accountMeta.keys()])
    .gte("transaction_date", `${sorted[0]}-01`)
    .lt("transaction_date", `${addMonths(sorted[sorted.length - 1], 1)}-01`)
    .limit(10000);
  if (txResult.error) throw new Error(txResult.error.message);

  const monthIndex = new Map(months.map((month, index) => [month, index]));

  type Acc = CostAccount & { itemMap: Map<string, CostItem> };
  const accounts = new Map<string, Acc>();

  for (const row of txResult.data as TxRow[]) {
    const index = monthIndex.get(row.transaction_date.slice(0, 7));
    const meta = accountMeta.get(row.pnl_account_code);
    if (index === undefined || !meta) continue;

    const recovery = Boolean(meta.is_contra);
    // 비용은 양수로, 비용회수는 들어온 금액을 양수로
    const amount = recovery ? Number(row.amount) : -Number(row.amount);

    let account = accounts.get(meta.code);
    if (!account) {
      account = {
        code: meta.code,
        name: meta.name_ko,
        behavior: recovery ? "RECOVERY" : meta.cost_behavior === "FIXED" ? "FIXED" : "VARIABLE",
        byMonth: months.map(() => 0),
        average: 0,
        count: 0,
        items: [],
        otherItemCount: 0,
        itemMap: new Map(),
      };
      accounts.set(meta.code, account);
    }
    account.byMonth[index] += amount;
    account.count += 1;

    const name = row.counterparty?.trim() || row.description?.trim() || row.category_l2 || "(이름 없음)";
    let item = account.itemMap.get(name);
    if (!item) {
      item = { name, category: row.category_l2, byMonth: months.map(() => 0), average: 0, count: 0 };
      account.itemMap.set(name, item);
    }
    item.byMonth[index] += amount;
    item.count += 1;
  }

  const result: CostAccount[] = [];
  for (const account of accounts.values()) {
    const items = [...account.itemMap.values()]
      .map((item) => ({ ...item, average: item.byMonth.reduce((sum, value) => sum + value, 0) / months.length }))
      .sort((a, b) => b.average - a.average);
    const { itemMap: _unused, ...rest } = account;
    void _unused;
    result.push({
      ...rest,
      average: account.byMonth.reduce((sum, value) => sum + value, 0) / months.length,
      items: items.slice(0, TOP_ITEMS_PER_ACCOUNT),
      otherItemCount: Math.max(0, items.length - TOP_ITEMS_PER_ACCOUNT),
    });
  }

  const order = (code: string) => accountMeta.get(code)?.sort_order ?? 9999;
  result.sort((a, b) => order(a.code) - order(b.code));

  return { months, accounts: result };
}
