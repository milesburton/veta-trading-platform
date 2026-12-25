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
  /** Swaptions: Bermudan from expiryYears, every exerciseEveryYears, to expiry + tenor. */
  exercise?: "european" | "bermudan";
  exerciseEveryYears?: number;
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

/** Post-trade, mirroring backend/src/rfq/rates-post-trade.ts. */
export interface Confirmation {
  status: "issued" | "affirmed";
  issuedAt: number;
  affirmedAt?: number;
  affirmedBy?: string;
}

export interface Clearing {
  status: "pending" | "cleared" | "rejected" | "terminated";
  ccp: string;
  submittedAt: number;
  ccpTradeId?: string;
  initialMargin?: number;
  clearedAt?: number;
  reason?: string;
}

/** A payment on our side: positive when we receive it, negative when we pay. */
export interface Settlement {
  id: string;
  kind: "premium" | "exercise-cash";
  amount: number;
  currency: string;
  payDate: string;
  status: "pending" | "settled";
  settledAt?: number;
}

export interface TradeEvent {
  at: number;
  type: string;
  detail: string;
}

export interface ExerciseRecord {
  decision: "exercised" | "expired";
  at: number;
  underlyingRate: number;
  intrinsic: number;
  underlyingTradeId?: string;
}

export interface RatesConfirmation {
  tradeId: string;
  confirmation: Confirmation | null;
  text: string;
}

export interface LifecycleSummary {
  asOf: number;
  exercised: string[];
  expired: string[];
  matured: string[];
  settled: string[];
  resubmitted: string[];
  booked: string[];
  held: string[];
}

export interface RatesTrade {
  tradeId: string;
  state: "LIVE" | "MATURED" | "CANCELLED" | "EXERCISED" | "EXPIRED";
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
  exercisedFrom?: string;
  confirmation?: Confirmation;
  clearing?: Clearing;
  settlements?: Settlement[];
  events?: TradeEvent[];
  exercise?: ExerciseRecord;
  exerciseCheckedThrough?: number;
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
