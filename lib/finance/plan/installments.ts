import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { addMonths } from "./simulate";

/*
 * 카드 할부 후보 찾기
 *
 * 뱅크샐러드는 할부 결제를 매달 같은 날, 같은 금액으로 기록한다.
 * 같은 카드·가맹점·금액이 연속된 달에 한 번씩 찍힌 건을 할부 후보로 본다.
 * 총 개월 수는 데이터에 없으므로 사용자가 확인해 일정으로 등록한다.
 */

const MIN_AMOUNT = 30000;
const LOOKBACK_MONTHS = 12;
// 할부가 아닌 정기 지출(월세·통신·보험·구독·공과금·세금)은 제외
const EXCLUDED_ACCOUNTS = new Set([
  "OPEX_HOUSING",
  "OPEX_TELECOM",
  "OPEX_INSURANCE",
  "OPEX_SUBSCRIPTION",
  "OPEX_UTILITIES",
  "OPEX_TAX",
]);

export type InstallmentCandidate = {
  counterparty: string;
  paymentMethod: string | null;
  monthlyAmount: number;
  firstMonth: string;
  lastMonth: string;
  paidMonths: number;
  ongoing: boolean;
};

export async function findInstallmentCandidates(
  supabase: SupabaseClient,
  userId: string,
  currentMonth: string
): Promise<InstallmentCandidate[]> {
  const since = `${addMonths(currentMonth, -LOOKBACK_MONTHS)}-01`;

  const { data, error } = await supabase
    .from("transactions")
    .select("transaction_date, counterparty, payment_method, amount, pnl_account_code")
    .eq("user_id", userId)
    .eq("include_in_ledger", true)
    .eq("source_type", "CARD")
    .eq("transaction_type", "EXPENSE")
    .lte("amount", -MIN_AMOUNT)
    .gte("transaction_date", since)
    .limit(5000);

  if (error) throw new Error(error.message);

  type Group = { counterparty: string; paymentMethod: string | null; amount: number; months: string[] };
  const groups = new Map<string, Group>();

  for (const row of data ?? []) {
    if (!row.counterparty || EXCLUDED_ACCOUNTS.has(row.pnl_account_code)) continue;
    const amount = -Number(row.amount);
    const key = `${row.counterparty}|${row.payment_method}|${amount}`;
    const group: Group = groups.get(key) ?? {
      counterparty: row.counterparty,
      paymentMethod: row.payment_method,
      amount,
      months: [],
    };
    group.months.push(String(row.transaction_date).slice(0, 7));
    groups.set(key, group);
  }

  const candidates: InstallmentCandidate[] = [];

  for (const group of groups.values()) {
    const months = [...group.months].sort();
    // 한 달에 두 번 이상이면 할부가 아니라 반복 구매로 본다
    if (new Set(months).size !== months.length) continue;

    // 가장 최근의 연속 구간
    const end = months.length - 1;
    let start = end;
    while (start > 0 && addMonths(months[start - 1], 1) === months[start]) start -= 1;
    const run = months.slice(start, end + 1);
    if (run.length < 2) continue;

    const lastMonth = run[run.length - 1];
    candidates.push({
      counterparty: group.counterparty,
      paymentMethod: group.paymentMethod,
      monthlyAmount: group.amount,
      firstMonth: run[0],
      lastMonth,
      paidMonths: run.length,
      ongoing: lastMonth >= addMonths(currentMonth, -1),
    });
  }

  return candidates.sort((a, b) => Number(b.ongoing) - Number(a.ongoing) || b.lastMonth.localeCompare(a.lastMonth));
}
