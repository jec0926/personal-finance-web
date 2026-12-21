/* 종합 포트폴리오 자산군 (서버·화면 공용) */

export const ASSET_CLASSES = ["CASH", "SAVINGS", "STOCK", "CRYPTO"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

export const ASSET_CLASS_META: Record<AssetClass, { label: string; color: string; help: string }> = {
  CASH: { label: "여유 현금", color: "#257de0", help: "입출금 통장·페이 머니·증권사 예수금" },
  SAVINGS: { label: "적금·예금", color: "#00b894", help: "적금·청약·예금 등 저축성 상품" },
  STOCK: { label: "주식·ETF", color: "#f47230", help: "국내외 주식·ETF·채권·펀드" },
  CRYPTO: { label: "코인", color: "#f2a600", help: "업비트 보유 코인" },
};
