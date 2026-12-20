/*
 * =========================================================
 * 관리회계 P&L 계정 결정
 *
 * pnl_mapping_rules (DB) 를 거래유형 + 대분류 + 소분류로 매칭한다.
 *   1. 사용자 규칙(user_id 있음) > 시스템 기본 규칙(user_id null)
 *   2. 소분류까지 일치 > 대분류까지 일치 > 거래유형만 일치
 *   3. priority 숫자가 작을수록 우선
 * =========================================================
 */

export type PnlSection =
  | "REVENUE"
  | "OPEX"
  | "NON_OP_INCOME"
  | "NON_OP_EXPENSE"
  | "ALLOCATION"
  | "EXCLUDED";

export type PnlAccount = {
  code: string;
  name_ko: string;
  section: PnlSection;
  cost_behavior: "FIXED" | "VARIABLE" | null;
  is_contra: boolean;
  sort_order: number;
};

export type PnlMappingRule = {
  id: string;
  user_id: string | null;
  transaction_type: string;
  category_l1: string | null;
  category_l2: string | null;
  account_code: string;
  priority: number;
  is_active: boolean;
};

export const UNCLASSIFIED_PNL_ACCOUNT = "EXC_UNCLASSIFIED";

export function resolvePnlAccountCode(
  rules: PnlMappingRule[],
  transaction: {
    transactionType: string;
    categoryL1: string | null;
    categoryL2: string | null;
  }
) {
  let best: { rule: PnlMappingRule; score: number } | null = null;

  for (const rule of rules) {
    if (!rule.is_active || rule.transaction_type !== transaction.transactionType) {
      continue;
    }
    if (rule.category_l1 !== null && rule.category_l1 !== transaction.categoryL1) {
      continue;
    }
    if (rule.category_l2 !== null && rule.category_l2 !== transaction.categoryL2) {
      continue;
    }

    const score =
      (rule.user_id ? 1000 : 0) +
      (rule.category_l2 !== null ? 20 : 0) +
      (rule.category_l1 !== null ? 10 : 0);

    if (
      !best ||
      score > best.score ||
      (score === best.score && rule.priority < best.rule.priority)
    ) {
      best = { rule, score };
    }
  }

  return best?.rule.account_code ?? UNCLASSIFIED_PNL_ACCOUNT;
}
