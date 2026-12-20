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
const ANNUAL_MONTHS = 12;

/* 1년에 몇 번만 나가는 계정(자동차세·지방세 등): 3개월 평균 대신 최근 12개월 합계 ÷ 12 */
export const ANNUALIZED_ACCOUNTS = new Set(["OPEX_TAX"]);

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
  annualized: boolean;
  items: CostItem[];
  otherItemCount: number;
};

export type CostBreakdown = {
  months: string[];
  accounts: CostAccount[];
};

/* PostgREST는 한 번에 최대 1,000행만 돌려주므로 나눠서 모두 읽는다 */
const PAGE_SIZE = 1000;

async function fetchTransactions(
  supabase: SupabaseClient,
  userId: string,
  accountCodes: string[],
  fromMonth: string,
  toMonthExclusive: string
): Promise<TxRow[]> {
  const rows: TxRow[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("transactions")
      .select("transaction_date, pnl_account_code, counterparty, description, category_l2, amount")
      .eq("user_id", userId)
      .eq("include_in_ledger", true)
      .in("pnl_account_code", accountCodes)
      .gte("transaction_date", `${fromMonth}-01`)
      .lt("transaction_date", `${toMonthExclusive}-01`)
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as TxRow[]));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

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
  months: string[],
  currentMonth: string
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
  const annualStart = addMonths(currentMonth, -(ANNUAL_MONTHS - 1));
  const queryStart = annualStart < sorted[0] ? annualStart : sorted[0];
  const queryEnd = currentMonth > sorted[sorted.length - 1] ? currentMonth : sorted[sorted.length - 1];
  const txRows = await fetchTransactions(supabase, userId, [...accountMeta.keys()], queryStart, addMonths(queryEnd, 1));

  const monthIndex = new Map(months.map((month, index) => [month, index]));

  type Acc = CostAccount & { itemMap: Map<string, CostItem & { total: number }>; annualTotal: number };
  const accounts = new Map<string, Acc>();

  for (const row of txRows) {
    const month = row.transaction_date.slice(0, 7);
    const meta = accountMeta.get(row.pnl_account_code);
    if (!meta) continue;
    const annualized = ANNUALIZED_ACCOUNTS.has(meta.code);
    const index = monthIndex.get(month);
    // 일반 계정은 기준 기간만, 연간 환산 계정은 최근 12개월 전체를 쓴다
    if (annualized ? month < annualStart || month > currentMonth : index === undefined) continue;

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
        annualized,
        annualTotal: 0,
        items: [],
        otherItemCount: 0,
        itemMap: new Map(),
      };
      accounts.set(meta.code, account);
    }
    if (index !== undefined) account.byMonth[index] += amount;
    account.annualTotal += amount;
    account.count += 1;

    const name = row.counterparty?.trim() || row.description?.trim() || row.category_l2 || "(이름 없음)";
    let item = account.itemMap.get(name);
    if (!item) {
      item = { name, category: row.category_l2, byMonth: months.map(() => 0), average: 0, count: 0, total: 0 };
      account.itemMap.set(name, item);
    }
    if (index !== undefined) item.byMonth[index] += amount;
    item.total += amount;
    item.count += 1;
  }

  const result: CostAccount[] = [];
  for (const account of accounts.values()) {
    const divisor = account.annualized ? ANNUAL_MONTHS : months.length;
    const items = [...account.itemMap.values()]
      .map(({ total, ...item }) => ({ ...item, average: total / divisor }))
      .sort((a, b) => b.average - a.average);
    const { itemMap: _items, annualTotal, ...rest } = account;
    void _items;
    result.push({
      ...rest,
      average: annualTotal / divisor,
      items: items.slice(0, TOP_ITEMS_PER_ACCOUNT),
      otherItemCount: Math.max(0, items.length - TOP_ITEMS_PER_ACCOUNT),
    });
  }

  const order = (code: string) => accountMeta.get(code)?.sort_order ?? 9999;
  result.sort((a, b) => order(a.code) - order(b.code));

  return { months, accounts: result };
}

/*
 * 수입 구성: 이번 달을 포함한 최근 12개월의 매출(급여·상여·부업)과 영업외수익(이자·용돈·지원금 등)
 * 비정기 수입이 얼마나, 얼마나 자주 들어왔는지 보고 시나리오의 추가 수입을 잡는 용도.
 */

export type IncomeItem = { name: string; category: string | null; total: number; count: number; lastMonth: string };

export type IncomeAccount = {
  code: string;
  name: string;
  section: "REVENUE" | "NON_OP_INCOME";
  total: number;
  average: number;
  count: number;
  monthsWithIncome: number;
  items: IncomeItem[];
};

export type IncomeBreakdown = { fromMonth: string; toMonth: string; monthCount: number; accounts: IncomeAccount[] };

export async function buildIncomeBreakdown(
  supabase: SupabaseClient,
  userId: string,
  currentMonth: string
): Promise<IncomeBreakdown> {
  // 비정기 수입은 들어온 즉시 보이도록 진행 중인 이번 달까지 포함
  const fromMonth = addMonths(currentMonth, -(ANNUAL_MONTHS - 1));
  const toMonth = currentMonth;

  const accountResult = await supabase
    .from("pnl_accounts")
    .select("code, name_ko, section, sort_order")
    .in("section", ["REVENUE", "NON_OP_INCOME"])
    .order("sort_order");
  if (accountResult.error) throw new Error(accountResult.error.message);
  const accountMeta = new Map(
    (accountResult.data as { code: string; name_ko: string; section: IncomeAccount["section"]; sort_order: number }[]).map(
      (row) => [row.code, row]
    )
  );

  const txRows = await fetchTransactions(supabase, userId, [...accountMeta.keys()], fromMonth, addMonths(currentMonth, 1));

  // 실제로 데이터가 있는 달 수로 나눈다 (수집 시작 전 달은 0으로 치지 않음)
  type Acc = IncomeAccount & { months: Set<string>; itemMap: Map<string, IncomeItem> };
  const accounts = new Map<string, Acc>();

  for (const row of txRows) {
    const meta = accountMeta.get(row.pnl_account_code);
    if (!meta) continue;
    const month = row.transaction_date.slice(0, 7);
    const amount = Number(row.amount);

    let account = accounts.get(meta.code);
    if (!account) {
      account = {
        code: meta.code,
        name: meta.name_ko,
        section: meta.section,
        total: 0,
        average: 0,
        count: 0,
        monthsWithIncome: 0,
        items: [],
        months: new Set(),
        itemMap: new Map(),
      };
      accounts.set(meta.code, account);
    }
    account.total += amount;
    account.count += 1;
    account.months.add(month);

    const name = row.counterparty?.trim() || row.description?.trim() || row.category_l2 || "(이름 없음)";
    const item = account.itemMap.get(name) ?? { name, category: row.category_l2, total: 0, count: 0, lastMonth: month };
    item.total += amount;
    item.count += 1;
    if (month > item.lastMonth) item.lastMonth = month;
    account.itemMap.set(name, item);
  }

  const dataMonths = await supabase
    .from("transactions")
    .select("transaction_date")
    .eq("user_id", userId)
    .eq("include_in_ledger", true)
    .gte("transaction_date", `${fromMonth}-01`)
    .order("transaction_date")
    .limit(1);
  const firstMonth = dataMonths.data?.[0]?.transaction_date?.slice(0, 7) ?? fromMonth;
  const start = firstMonth > fromMonth ? firstMonth : fromMonth;
  const [sy, sm] = start.split("-").map(Number);
  const [ty, tm] = toMonth.split("-").map(Number);
  const monthCount = Math.max(1, (ty - sy) * 12 + (tm - sm) + 1);

  const order = (code: string) => accountMeta.get(code)?.sort_order ?? 9999;
  const result = [...accounts.values()]
    .map(({ months, itemMap, ...rest }) => ({
      ...rest,
      average: rest.total / monthCount,
      monthsWithIncome: months.size,
      items: [...itemMap.values()].sort((a, b) => b.total - a.total).slice(0, TOP_ITEMS_PER_ACCOUNT),
    }))
    .sort((a, b) => order(a.code) - order(b.code));

  return { fromMonth: start, toMonth, monthCount, accounts: result };
}
