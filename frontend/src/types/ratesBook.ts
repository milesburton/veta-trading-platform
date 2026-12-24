/** Rates book types, mirroring backend/src/rfq/rates-products.ts and rates-book.ts. */

export type RateIndex = "SOFR" | "SONIA" | "ESTR";
export type TradeSide = "buy" | "sell";

export interface IndexConvention {
  index: RateIndex;
  currency: "USD" | "GBP" | "EUR";
  label: string;
  dayCount: string;
  fixedFrequency: number;
  spotLagDays: number;
}

export interface RatesCatalogue {
  indices: IndexConvention[];
  books: string[];
  productTypes: { type: string; label: string }[];
}

export interface SwapTerms {
  startYears: number;
  tenorYears: number;
  fixedRate: number;
  direction: "pay-fixed" | "receive-fixed";
  notional: number;
}

export interface OptionTerms {
  instrument: "swaption" | "cap" | "floor" | "bond-option";
  side?: "payer" | "receiver" | "call" | "put";
  expiryYears?: number;
  tenorYears: number;
  strike: number;
  vol: number;
  notional?: number;
  couponRate?: number;
}

export interface StrategyTerms {
  family: "swaption" | "capfloor" | "bond";
  strategy: string;
  expiryYears?: number;
  tenorYears: number;
  strike: number;
  vol: number;
  notional?: number;
}

export type RatesProduct =
  | { type: "irs"; index: RateIndex; swap: SwapTerms }
  | { type: "option"; index: RateIndex; settlement?: "physical" | "cash"; option: OptionTerms }
  | { type: "strategy"; index: RateIndex; strategy: StrategyTerms };

export interface ProductMark {
  pv: number;
  premium: number;
  premiumUnit: "bp" | "per100" | "rate";
  delta: number;
  dv01: number;
  vega: number;
  theta: number;
  matured: boolean;
}

export interface RatesQuote {
  description: string;
  side: TradeSide;
  mark: ProductMark;
  hedge: { product: RatesProduct; description: string } | null;
}

export interface BookTradeRequest {
  product: RatesProduct;
  side?: TradeSide;
  counterparty?: string;
  book?: string;
  deltaHedge?: boolean;
}

export interface RatesTrade {
  tradeId: string;
  state: "LIVE" | "MATURED" | "CANCELLED";
  product: RatesProduct;
  side: TradeSide;
  description: string;
  counterparty: string;
  book: string;
  traderId: string;
  bookedAt: number;
  bookedPv: number;
  premium: number;
  premiumUnit: ProductMark["premiumUnit"];
  hedgeFor?: string;
  ts: number;
}

export interface RiskTotals {
  pv: number;
  pnl: number;
  delta: number;
  dv01: number;
  vega: number;
  theta: number;
}

export interface PositionRow extends RiskTotals {
  tradeId: string;
  description: string;
  book: string;
  counterparty: string;
  side: TradeSide;
  bookedAt: number;
  bookedPv: number;
  matured: boolean;
  hedgeFor?: string;
}

export interface RatesPositions {
  rows: PositionRow[];
  totals: RiskTotals;
  byBook: (RiskTotals & { book: string; trades: number })[];
  markedAt: number;
}
