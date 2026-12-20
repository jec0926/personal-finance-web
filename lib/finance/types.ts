export type SourceType =
  | "BANK"
  | "CARD"
  | "PAY"
  | "OTHER";

/*
 * 거래 원천 시스템.
 * 뱅크샐러드 내보내기가 기준 원본이고
 * 우리은행/우리카드 원본 XLS는 보조 자료다.
 */
export type SourceSystem =
  | "WOORI_BANK"
  | "WOORI_CARD"
  | "BANKSALAD";

export type TransactionType =
  | "EXPENSE"
  | "INCOME"
  | "CARD_SETTLEMENT"
  | "DEBT_PAYMENT"
  | "INVESTMENT_TRANSFER"
  | "INTERNAL_TRANSFER"
  | "REFUND"
  | "REIMBURSEMENT"
  | "OTHER"
  | "REVIEW_REQUIRED";

export type FixedVariable =
  | "FIXED"
  | "VARIABLE"
  | null;

export type EssentialOptional =
  | "ESSENTIAL"
  | "OPTIONAL"
  | null;

export type ClassificationResult = {
  transactionType: TransactionType;

  categoryL1: string | null;
  categoryL2: string | null;

  fixedVariable: FixedVariable;

  essentialOptional:
    EssentialOptional;

  reviewRequired: boolean;
};

export type ParsedTransaction = {
  transactionDate: string;

  sourceType: SourceType;

  accountName: string | null;

  counterparty: string | null;
  description: string | null;

  transactionType:
    TransactionType;

  categoryL1: string | null;
  categoryL2: string | null;

  fixedVariable:
    FixedVariable;

  essentialOptional:
    EssentialOptional;

  amount: number;

  grossAmount: number | null;
  benefitAmount: number | null;
  feeAmount: number | null;
  netAmount: number | null;

  originalAmount: number | null;
  originalCurrency: string | null;
  exchangeRate: number | null;

  reviewRequired: boolean;

  sourceRow: number;

  rawData: Record<
    string,
    unknown
  >;
};