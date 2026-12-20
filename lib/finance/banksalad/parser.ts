import * as XLSX from "xlsx";

/*
 * =========================================================
 * 뱅크샐러드 내보내기 xlsx 파서
 *
 * 시트 구성
 *   - 뱅샐현황  : 고객정보 / 현금흐름 / 재무현황 / 보험 / 투자 / 대출
 *   - 가계부 내역: 날짜, 시간, 타입, 대분류, 소분류, 내용, 금액, 화폐, 결제수단, 메모
 *
 * 뱅샐현황은 셀 병합이 많고 SheetJS가 빈 행·열을 잘라내므로
 * 고정 좌표가 아니라 "구역 제목"과 "헤더 이름"으로 위치를 찾는다.
 * 원본의 총계 셀은 수식 캐시가 0으로 저장되어 있어 사용하지 않고 직접 합산한다.
 * 이름·이메일 등 개인정보는 읽지 않는다.
 * =========================================================
 */

export type BanksaladRawTransaction = {
  rowNumber: number;
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM:SS
  type: string; // 지출 / 수입 / 이체
  categoryL1: string | null;
  categoryL2: string | null;
  content: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  memo: string | null;
};

export type BanksaladSnapshotItem = {
  side: "ASSET" | "LIABILITY";
  assetClass: string;
  productName: string;
  amount: number;
  isLiquid: boolean;
  sortOrder: number;
};

export type BanksaladLoan = {
  loanType: string | null;
  lender: string | null;
  productName: string;
  principal: number;
  balance: number;
  interestRate: number | null;
  openedOn: string | null;
  maturesOn: string | null;
};

export type BanksaladInsurance = {
  insurer: string | null;
  productName: string;
  contractStatus: string | null;
  totalPaid: number | null;
  contractDate: string | null;
  maturityDate: string | null;
};

export type BanksaladInvestment = {
  productType: string | null;
  institution: string | null;
  productName: string;
  principal: number | null;
  valuation: number | null;
  returnRate: number | null;
  openedOn: string | null;
  maturesOn: string | null;
};

export type BanksaladCashflow = {
  months: string[];
  rows: { label: string; values: number[] }[];
};

export type BanksaladSnapshot = {
  asOfDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  creditScore: number | null;
  creditBureau: string | null;
  items: BanksaladSnapshotItem[];
  loans: BanksaladLoan[];
  insurances: BanksaladInsurance[];
  investments: BanksaladInvestment[];
  cashflow: BanksaladCashflow | null;
  totalAssets: number;
  totalLiabilities: number;
  liquidAssets: number;
};

export type BanksaladWorkbook = {
  transactions: BanksaladRawTransaction[];
  snapshot: BanksaladSnapshot;
};

const SUMMARY_SHEET = "뱅샐현황";
const LEDGER_SHEET = "가계부 내역";

// 비상금(즉시 인출 가능) 자산 구분
const LIQUID_ASSET_CLASSES = new Set([
  "자유입출금 자산",
  "현금 자산",
  "전자금융 자산",
]);

type Row = unknown[];

/*
 * ---------------------------------------------------------
 * 값 변환
 * ---------------------------------------------------------
 */

function text(value: unknown) {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).replace(/\s+/g, " ").trim();
}

// 헤더 비교용: 줄바꿈·공백 제거 ("신용점수\n(KCB)" → "신용점수(KCB)")
function label(value: unknown) {
  return text(value).replace(/\s+/g, "");
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  const cleaned = text(value).replace(/[,원%\s]/g, "");

  if (!cleaned || cleaned === "-") {
    return null;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);

function excelSerialToDate(serial: number) {
  const date = new Date(EXCEL_EPOCH_UTC + Math.floor(serial) * 86400000);
  return date.toISOString().slice(0, 10);
}

function toDate(value: unknown): string | null {
  let result: string | null = null;

  if (typeof value === "number" && Number.isFinite(value)) {
    result = excelSerialToDate(value);
  } else if (value instanceof Date && !Number.isNaN(value.getTime())) {
    result = value.toISOString().slice(0, 10);
  } else {
    const match = text(value).match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (match) {
      result = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    }
  }

  // 9999-12-31 등 "만기 없음" 표시값은 null로 저장
  if (result && Number(result.slice(0, 4)) >= 9000) {
    return null;
  }

  return result;
}

function toTime(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const fraction = value - Math.floor(value);
    const seconds = Math.min(86399, Math.round(fraction * 86400));
    const hh = String(Math.floor(seconds / 3600)).padStart(2, "0");
    const mm = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
    const ss = String(seconds % 60).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  const match = text(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    return null;
  }

  return `${match[1].padStart(2, "0")}:${match[2]}:${match[3] ?? "00"}`;
}

function nullIfUnclassified(value: unknown) {
  const result = text(value);
  return !result || result === "미분류" ? null : result;
}

/*
 * ---------------------------------------------------------
 * 시트 탐색 도우미
 * ---------------------------------------------------------
 */

function sheetRows(workbook: XLSX.WorkBook, sheetName: string): Row[] {
  const sheet = workbook.Sheets[sheetName];

  if (!sheet) {
    throw new Error(
      `뱅크샐러드 파일 형식이 아닙니다. '${sheetName}' 시트를 찾지 못했습니다.`
    );
  }

  return XLSX.utils.sheet_to_json<Row>(sheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
  });
}

// "3.재무현황" 같은 구역 제목 행
function findSectionRow(rows: Row[], title: string, from = 0) {
  for (let index = from; index < rows.length; index += 1) {
    if (
      rows[index].some(
        (cell) => label(cell).replace(/^\d+\./, "") === title
      )
    ) {
      return index;
    }
  }
  return -1;
}

// 구역 제목은 "3.재무현황"처럼 숫자+마침표+한글인 문자열 셀이다.
// (금리 1.7 같은 숫자 셀을 제목으로 오인하지 않도록 문자열만 본다)
function isSectionTitleRow(row: Row) {
  return row.some(
    (cell) => typeof cell === "string" && /^\d+\.\s*[가-힣]/.test(cell.trim())
  );
}

// 구역 시작 이후, 특정 헤더 라벨을 포함한 첫 행
function findHeaderRow(rows: Row[], from: number, requiredLabel: string) {
  for (let index = from; index < rows.length; index += 1) {
    if (index > from && isSectionTitleRow(rows[index])) {
      return -1;
    }
    if (rows[index].some((cell) => label(cell).startsWith(requiredLabel))) {
      return index;
    }
  }
  return -1;
}

function columnIndexes(row: Row, headerLabel: string) {
  const indexes: number[] = [];
  row.forEach((cell, index) => {
    if (label(cell).startsWith(headerLabel)) {
      indexes.push(index);
    }
  });
  return indexes;
}

function isBlankRow(row: Row) {
  return row.every((cell) => text(cell) === "");
}

/*
 * 헤더 + 데이터 행 형태의 표를 읽는다.
 * "총계" 행, 다음 구역 제목, 시트 끝에서 멈춘다.
 */
function readTable(
  rows: Row[],
  sectionTitle: string,
  headers: string[]
): Record<string, unknown>[] {
  const section = findSectionRow(rows, sectionTitle);
  if (section < 0) {
    return [];
  }

  const headerRowIndex = findHeaderRow(rows, section, headers[0]);
  if (headerRowIndex < 0) {
    return [];
  }

  const headerRow = rows[headerRowIndex];
  const columnByHeader = new Map<string, number>();

  for (const header of headers) {
    const [index] = columnIndexes(headerRow, header);
    if (index !== undefined) {
      columnByHeader.set(header, index);
    }
  }

  const records: Record<string, unknown>[] = [];

  for (let index = headerRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];

    if (isSectionTitleRow(row)) {
      break;
    }
    if (row.some((cell) => label(cell) === "총계")) {
      break;
    }
    if (isBlankRow(row)) {
      continue;
    }

    const record: Record<string, unknown> = {};
    for (const [header, column] of columnByHeader) {
      record[header] = row[column];
    }
    records.push(record);
  }

  return records;
}

/*
 * ---------------------------------------------------------
 * 뱅샐현황
 * ---------------------------------------------------------
 */

function parseCreditScore(rows: Row[]) {
  const section = findSectionRow(rows, "고객정보");
  if (section < 0) {
    return { creditScore: null, creditBureau: null };
  }

  const headerRowIndex = findHeaderRow(rows, section, "신용점수");
  if (headerRowIndex < 0 || headerRowIndex + 1 >= rows.length) {
    return { creditScore: null, creditBureau: null };
  }

  const [column] = columnIndexes(rows[headerRowIndex], "신용점수");
  const bureau = label(rows[headerRowIndex][column]).match(/\(([^)]+)\)/)?.[1] ?? null;
  const score = toNumber(rows[headerRowIndex + 1][column]);

  return {
    creditScore: score !== null && score > 0 ? Math.round(score) : null,
    creditBureau: bureau,
  };
}

function parseCashflow(rows: Row[]): BanksaladCashflow | null {
  const section = findSectionRow(rows, "현금흐름현황");
  if (section < 0) {
    return null;
  }

  const headerRowIndex = findHeaderRow(rows, section, "항목");
  if (headerRowIndex < 0) {
    return null;
  }

  const headerRow = rows[headerRowIndex];
  const [labelColumn] = columnIndexes(headerRow, "항목");
  const monthColumns: { month: string; column: number }[] = [];

  headerRow.forEach((cell, column) => {
    if (/^\d{4}-\d{2}$/.test(text(cell))) {
      monthColumns.push({ month: text(cell), column });
    }
  });

  const result: BanksaladCashflow = {
    months: monthColumns.map(({ month }) => month),
    rows: [],
  };

  for (let index = headerRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (isSectionTitleRow(row)) {
      break;
    }

    const rowLabel = text(row[labelColumn]);
    // 총계 행은 원본 수식 캐시가 0이라 저장하지 않는다
    if (!rowLabel || rowLabel.includes("총계")) {
      continue;
    }

    result.rows.push({
      label: rowLabel,
      values: monthColumns.map(({ column }) => toNumber(row[column]) ?? 0),
    });
  }

  return result;
}

function parseBalanceSheet(rows: Row[]): BanksaladSnapshotItem[] {
  const section = findSectionRow(rows, "재무현황");
  if (section < 0) {
    return [];
  }

  // "항목 | 상품명 | 금액 | 항목 | 상품명 | 금액" (왼쪽 자산, 오른쪽 부채)
  let headerRowIndex = -1;
  for (let index = section; index < rows.length; index += 1) {
    if (
      columnIndexes(rows[index], "항목").length >= 2 &&
      columnIndexes(rows[index], "금액").length >= 2
    ) {
      headerRowIndex = index;
      break;
    }
  }

  if (headerRowIndex < 0) {
    return [];
  }

  const headerRow = rows[headerRowIndex];
  const [assetClassColumn, liabilityClassColumn] = columnIndexes(headerRow, "항목");
  const [assetNameColumn, liabilityNameColumn] = columnIndexes(headerRow, "상품명");
  const [assetAmountColumn, liabilityAmountColumn] = columnIndexes(headerRow, "금액");

  const sides = [
    {
      side: "ASSET" as const,
      classColumn: assetClassColumn,
      nameColumn: assetNameColumn,
      amountColumn: assetAmountColumn,
      totalLabel: "총자산",
    },
    {
      side: "LIABILITY" as const,
      classColumn: liabilityClassColumn,
      nameColumn: liabilityNameColumn,
      amountColumn: liabilityAmountColumn,
      totalLabel: "총부채",
    },
  ];

  const items: BanksaladSnapshotItem[] = [];

  for (const config of sides) {
    let currentClass = "";
    let sortOrder = 0;

    for (let index = headerRowIndex + 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (isSectionTitleRow(row)) {
        break;
      }

      const classText = text(row[config.classColumn]);
      if (classText === config.totalLabel || classText === "순자산") {
        break;
      }

      // 병합 셀은 첫 행에만 값이 있으므로 직전 구분을 이어 쓴다
      if (classText) {
        currentClass = classText;
      }

      const productName = text(row[config.nameColumn]);
      if (!currentClass || !productName) {
        continue;
      }

      items.push({
        side: config.side,
        assetClass: currentClass,
        productName,
        amount: toNumber(row[config.amountColumn]) ?? 0,
        isLiquid: config.side === "ASSET" && LIQUID_ASSET_CLASSES.has(currentClass),
        sortOrder: sortOrder++,
      });
    }
  }

  return items;
}

function parseLoans(rows: Row[]): BanksaladLoan[] {
  return readTable(rows, "대출현황", [
    "대출종류",
    "금융사",
    "상품명",
    "대출원금",
    "대출잔액",
    "대출금리",
    "대출신규일",
    "대출만기일",
  ])
    .filter((record) => text(record["상품명"]))
    .map((record) => ({
      loanType: text(record["대출종류"]) || null,
      lender: text(record["금융사"]) || null,
      productName: text(record["상품명"]),
      principal: toNumber(record["대출원금"]) ?? 0,
      balance: toNumber(record["대출잔액"]) ?? 0,
      interestRate: toNumber(record["대출금리"]),
      openedOn: toDate(record["대출신규일"]),
      maturesOn: toDate(record["대출만기일"]),
    }));
}

function parseInsurances(rows: Row[]): BanksaladInsurance[] {
  return readTable(rows, "보험현황", [
    "금융사",
    "보험명",
    "계약상태",
    "총납입금",
    "계약일자",
    "만기일자",
  ])
    .filter((record) => text(record["보험명"]))
    .map((record) => ({
      insurer: text(record["금융사"]) || null,
      productName: text(record["보험명"]),
      contractStatus: text(record["계약상태"]) || null,
      totalPaid: toNumber(record["총납입금"]),
      contractDate: toDate(record["계약일자"]),
      maturityDate: toDate(record["만기일자"]),
    }));
}

function parseInvestments(rows: Row[]): BanksaladInvestment[] {
  return readTable(rows, "투자현황", [
    "투자상품종류",
    "금융사",
    "상품명",
    "투자원금",
    "평가금액",
    "수익률",
    "가입일자",
    "만기일자",
  ])
    .filter((record) => text(record["상품명"]))
    .map((record) => ({
      productType: text(record["투자상품종류"]) || null,
      institution: text(record["금융사"]) || null,
      productName: text(record["상품명"]),
      principal: toNumber(record["투자원금"]),
      valuation: toNumber(record["평가금액"]),
      returnRate: toNumber(record["수익률"]),
      openedOn: toDate(record["가입일자"]),
      maturesOn: toDate(record["만기일자"]),
    }));
}

/*
 * ---------------------------------------------------------
 * 가계부 내역
 * ---------------------------------------------------------
 */

const LEDGER_HEADERS = [
  "날짜",
  "시간",
  "타입",
  "대분류",
  "소분류",
  "내용",
  "금액",
  "화폐",
  "결제수단",
  "메모",
] as const;

function parseLedger(rows: Row[]): BanksaladRawTransaction[] {
  const headerRowIndex = rows.findIndex((row) =>
    ["날짜", "타입", "금액"].every((header) =>
      row.some((cell) => label(cell) === header)
    )
  );

  if (headerRowIndex < 0) {
    throw new Error("가계부 내역의 헤더(날짜·타입·금액)를 찾지 못했습니다.");
  }

  const column = new Map<string, number>();
  rows[headerRowIndex].forEach((cell, index) => {
    const name = label(cell);
    if ((LEDGER_HEADERS as readonly string[]).includes(name)) {
      column.set(name, index);
    }
  });

  for (const required of ["날짜", "타입", "내용", "금액", "결제수단"]) {
    if (!column.has(required)) {
      throw new Error(`가계부 내역에 '${required}' 열이 없습니다.`);
    }
  }

  const cell = (row: Row, name: string) => {
    const index = column.get(name);
    return index === undefined ? null : row[index];
  };

  const transactions: BanksaladRawTransaction[] = [];

  for (let index = headerRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (isBlankRow(row)) {
      continue;
    }

    const date = toDate(cell(row, "날짜"));
    const amount = toNumber(cell(row, "금액"));

    if (!date || amount === null) {
      continue;
    }

    transactions.push({
      // 엑셀 행 번호(1부터, 헤더 포함)
      rowNumber: index + 1,
      date,
      time: toTime(cell(row, "시간")),
      type: text(cell(row, "타입")),
      categoryL1: nullIfUnclassified(cell(row, "대분류")),
      categoryL2: nullIfUnclassified(cell(row, "소분류")),
      content: text(cell(row, "내용")),
      amount,
      currency: text(cell(row, "화폐")) || "KRW",
      paymentMethod: text(cell(row, "결제수단")),
      memo: text(cell(row, "메모")) || null,
    });
  }

  return transactions;
}

/*
 * ---------------------------------------------------------
 * 진입점
 * ---------------------------------------------------------
 */

// "홍길동님_2025-12-20~2026-12-20.zip" → 기간
export function parsePeriodFromFilename(filename: string | null | undefined) {
  const match = (filename ?? "").match(
    /(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/
  );
  return match ? { start: match[1], end: match[2] } : null;
}

export function isBanksaladWorkbook(buffer: Buffer) {
  try {
    const workbook = XLSX.read(buffer, { type: "buffer", bookSheets: true });
    return (
      workbook.SheetNames.includes(SUMMARY_SHEET) &&
      workbook.SheetNames.includes(LEDGER_SHEET)
    );
  } catch {
    return false;
  }
}

export function parseBanksaladWorkbook(
  buffer: Buffer,
  options: { filename?: string | null } = {}
): BanksaladWorkbook {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });

  const summaryRows = sheetRows(workbook, SUMMARY_SHEET);
  const transactions = parseLedger(sheetRows(workbook, LEDGER_SHEET));

  const items = parseBalanceSheet(summaryRows);
  const { creditScore, creditBureau } = parseCreditScore(summaryRows);

  const dates = transactions.map((transaction) => transaction.date).sort();
  const period = parsePeriodFromFilename(options.filename);
  const periodStart = period?.start ?? dates[0] ?? null;
  const periodEnd = period?.end ?? dates[dates.length - 1] ?? null;

  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

  return {
    transactions,
    snapshot: {
      asOfDate: periodEnd ?? new Date().toISOString().slice(0, 10),
      periodStart,
      periodEnd,
      creditScore,
      creditBureau,
      items,
      loans: parseLoans(summaryRows),
      insurances: parseInsurances(summaryRows),
      investments: parseInvestments(summaryRows),
      cashflow: parseCashflow(summaryRows),
      totalAssets: sum(
        items.filter((item) => item.side === "ASSET").map((item) => item.amount)
      ),
      totalLiabilities: sum(
        items.filter((item) => item.side === "LIABILITY").map((item) => item.amount)
      ),
      liquidAssets: sum(
        items.filter((item) => item.isLiquid).map((item) => item.amount)
      ),
    },
  };
}
