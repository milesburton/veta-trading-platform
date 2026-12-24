/**
 * Analytics types, mirrored from backend/src/analytics/types.ts
 */

export type OptionType = "call" | "put";

export interface Greeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
}

export interface OptionQuoteRequest {
  symbol: string;
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  riskFreeRate?: number;
}

export interface OptionQuoteResponse {
  symbol: string;
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  spotPrice: number;
  impliedVol: number;
  price: number;
  greeks: Greeks;
  computedAt: number;
}

export interface ScenarioCell {
  spotPct: number;
  volPct: number;
  optionPrice: number;
  pnl: number;
  pnlPct: number;
  p5: number;
  p25: number;
  mean: number;
  p75: number;
  p95: number;
}

export interface ScenarioRequest {
  symbol: string;
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  riskFreeRate?: number;
  spotShocks: number[];
  volShocks: number[];
  timeDays?: number;
  paths?: number;
}

export interface ScenarioResponse {
  symbol: string;
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  spotPrice: number;
  impliedVol: number;
  baselinePrice: number;
  spotShocks: number[];
  volShocks: number[];
  cells: ScenarioCell[][];
  computedAt: number;
}

export type SignalStrength = "STRONG_BUY" | "BUY" | "NEUTRAL" | "SELL" | "STRONG_SELL";

export interface SignalInput {
  score: number;
  direction: "long" | "short" | "neutral";
  confidence: number;
  factors: { name: string; weight: number; contribution: number }[];
}

export interface Recommendation {
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  price: number;
  score: number;
  signalStrength: SignalStrength;
  reasons: string[];
  greeks: Greeks;
  impliedVol: number;
  scoringMode: "rule-based" | "signal-driven";
  signalScore?: number;
  signalConfidence?: number;
  signalDirection?: string;
  topFactors?: { name: string; contribution: number }[];
}

export interface RecommendationRequest {
  symbol: string;
  riskFreeRate?: number;
  strikes?: number[];
  expiries?: number[];
  signal?: SignalInput;
}

export interface RecommendationResponse {
  symbol: string;
  spotPrice: number;
  impliedVol: number;
  recommendations: Recommendation[];
  computedAt: number;
}

export interface VolProfileSample {
  ts: number;
  vol: number;
}

export interface VolProfileResponse {
  symbol: string;
  spotPrice: number | null;
  ewmaVol: number;
  rollingVol: number;
  series: VolProfileSample[];
  computedAt: number;
}

export interface BondPriceRequest {
  face?: number;
  couponRate: number;
  periodsPerYear?: number;
  totalPeriods: number;
  yieldAnnual: number;
}

export interface BondPriceResponse {
  price: number;
  yieldAnnual: number;
  modifiedDuration: number;
  convexity: number;
  dv01: number;
  cashFlows: { t: number; cf: number; pv: number }[];
  computedAt: number;
}

export interface NelsonSiegelParams {
  beta0: number;
  beta1: number;
  beta2: number;
  lambda: number;
}

export interface YieldCurvePoint {
  tenorYears: number;
  tenorLabel: string;
  spotRate: number;
}

export interface ForwardRate {
  fromYears: number;
  toYears: number;
  label: string;
  rate: number;
}

export interface YieldCurveRequest {
  params?: Partial<NelsonSiegelParams>;
}

export interface YieldCurveResponse {
  curve: YieldCurvePoint[];
  forwardRates: ForwardRate[];
  computedAt: number;
}

export interface PriceFanStep {
  step: number;
  tSecs: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface PriceFanResponse {
  symbol: string;
  spotPrice: number;
  impliedVol: number;
  riskFreeRate: number;
  steps: PriceFanStep[];
  computedAt: number;
}

export interface GreeksSurfacePoint {
  strike: number;
  moneyness: number;
  callDelta: number;
  gamma: number;
  theta: number;
  vega: number;
  callPrice: number;
}

export interface GreeksSurfaceResponse {
  symbol: string;
  spotPrice: number;
  impliedVol: number;
  expirySecs: number;
  strikes: GreeksSurfacePoint[];
  computedAt: number;
}

export interface SpreadAnalysisRequest {
  couponRate: number;
  totalPeriods: number;
  periodsPerYear?: number;
  yieldAnnual: number;
  face?: number;
  nsParams?: Partial<NelsonSiegelParams>;
}

export interface SpreadAnalysisResponse {
  bondYield: number;
  tenorYears: number;
  govSpotRate: number;
  gSpread: number; // basis points
  zSpread: number; // basis points
  oas: number; // basis points
  computedAt: number;
}

export interface BondPosition {
  faceValue: number;
  couponRate: number;
  totalPeriods: number;
  periodsPerYear?: number;
  yieldAnnual: number;
  quantity: number;
}

export interface DurationLadderResponse {
  positions: {
    bondIndex: number;
    totalDv01: number;
    modifiedDuration: number;
    contributions: {
      bondIndex: number;
      tenorLabel: string;
      dv01Contribution: number;
    }[];
  }[];
  buckets: {
    tenorLabel: string;
    tenorYears: number;
    netDv01: number;
  }[];
  totalPortfolioDv01: number;
  computedAt: number;
}

export interface VolSurfacePoint {
  expirySecs: number;
  expiryLabel: string;
  moneyness: number;
  strike: number;
  impliedVol: number;
}

export interface VolSurfaceResponse {
  symbol: string;
  spotPrice: number;
  atTheMoneyVol: number;
  expiries: number[];
  moneynesses: number[];
  surface: VolSurfacePoint[];
  computedAt: number;
}

export type RateOptionInstrument = "swaption" | "cap" | "floor" | "bond-option";

/** Black (lognormal, e.g. 0.2) or Bachelier (normal, absolute: 0.0085 = 85bp, or price points). */
export type RateOptionVolType = "lognormal" | "normal";

/** SABR smile; the request's vol becomes the at-the-money vol. */
export interface RateOptionSmile {
  beta?: number; // 0 to 1; defaults to 0.5 for rates, 1 for bond options
  rho: number; // -1 to 1: skew
  nu: number; // vol of vol, 0 to 5: curvature
}

export interface SmilePoint {
  strike: number;
  vol: number;
}

/** Swaptions are payer or receiver; bond options are call or put; caps and floors ignore it. */
export type RateOptionSide = "payer" | "receiver" | "call" | "put";

export interface RateOptionRequest {
  instrument: RateOptionInstrument;
  side?: RateOptionSide;
  expiryYears?: number; // option expiry; caps and floors start today and ignore it
  tenorYears: number; // swap tenor, cap length, or bond life after expiry
  strike: number; // rate as a decimal (swaption, cap, floor) or clean price per 100 (bond option)
  vol: number; // Black (lognormal) volatility, e.g. 0.2
  notional?: number; // default 10,000,000
  couponRate?: number; // bond option only, default 0.045
  smile?: RateOptionSmile; // leave out for a flat vol
  volType?: RateOptionVolType; // default lognormal
  curve?: Partial<NelsonSiegelParams>;
}

export interface RateOptionGreeks {
  delta: number; // PV change for +1bp in the forward rate, or +1.00 in the forward bond price
  gamma: number; // change in delta for a further +1bp (or +1.00)
  vega: number; // PV change for +1 vol point
  theta: number; // PV change per calendar day, curve unchanged
  dv01: number; // PV change for a +1bp parallel shift of the whole curve
}

export interface CapletRow {
  resetYears: number;
  payYears: number;
  forward: number;
  vol: number; // Black vol used for this caplet
  price: number;
}

export interface RateOptionResponse {
  instrument: RateOptionInstrument;
  side: RateOptionSide;
  expiryYears: number;
  tenorYears: number;
  strike: number;
  vol: number;
  notional: number;
  forward: number; // forward swap rate (swaption, cap, floor) or forward bond price (bond option)
  annuity: number; // PV of 1 per unit rate on the fixed leg, or the discount factor to expiry
  price: number; // PV in currency
  premium: number; // price in bp of notional (rates) or per 100 (bond option)
  premiumUnit: "bp" | "per100";
  volType: RateOptionVolType;
  vegaUnit: "vol-point" | "bp" | "tenth-point"; // vega per 1 vol pt, 1bp normal, or 0.1 price pt
  equivalentVol?: number; // same price in the other convention (single options only)
  strikeVol: number; // vol at the strike (PV-weighted across caplets); equals vol when flat
  smile?: Required<RateOptionSmile>;
  smileCurve?: SmilePoint[];
  greeks: RateOptionGreeks;
  caplets?: CapletRow[];
  computedAt: number;
}

/** Rate option strategies: several options of one family priced together. */
export type RateOptionFamily = "swaption" | "capfloor" | "bond";

export type RateOptionStrategyId =
  | "straddle"
  | "strangle"
  | "bull-spread"
  | "bear-spread"
  | "risk-reversal"
  | "collar"
  | "butterfly"
  | "condor"
  | "ratio-spread"
  | "custom";

/** A call on the forward (payer, cap, bond call) or a put (receiver, floor, bond put). */
export type StrategyLegKind = "up" | "down";

export interface StrategyLegInput {
  kind: StrategyLegKind;
  strike: number; // same units as RateOptionRequest.strike
  quantity: number; // positive long, negative short, in multiples of the notional
  vol?: number; // defaults to the request's vol
}

export interface RateOptionStrategyRequest {
  family: RateOptionFamily;
  strategy: RateOptionStrategyId;
  expiryYears?: number; // swaptions and bond options
  tenorYears: number;
  strike: number; // centre strike for a named strategy; custom legs carry their own
  width?: number; // strike spacing: rate decimal (default 0.005) or price points (default 2)
  vol: number;
  notional?: number;
  couponRate?: number;
  legs?: StrategyLegInput[]; // custom only
  smile?: RateOptionSmile;
  volType?: RateOptionVolType;
  curve?: Partial<NelsonSiegelParams>;
}

export interface StrategyLegResult {
  kind: StrategyLegKind;
  instrument: RateOptionInstrument;
  side: RateOptionSide;
  strike: number;
  quantity: number;
  vol: number; // vol at this leg's strike
  premium: number; // one unit, in the strategy's premium unit
  price: number; // one unit, PV
  pv: number; // quantity × price
  greeks: RateOptionGreeks; // for the whole leg (quantity included)
}

export interface PayoffPoint {
  forward: number; // forward at expiry
  pnl: number; // value at expiry less today's net premium, PV
}

export interface RateOptionStrategyResponse {
  family: RateOptionFamily;
  strategy: RateOptionStrategyId;
  label: string;
  forward: number;
  notional: number;
  legs: StrategyLegResult[];
  price: number; // net PV: positive means you pay (a debit)
  premium: number;
  premiumUnit: "bp" | "per100";
  volType: RateOptionVolType;
  vegaUnit: RateOptionResponse["vegaUnit"];
  greeks: RateOptionGreeks;
  payoff: PayoffPoint[];
  smileCurve?: SmilePoint[];
  breakevens: number[];
  maxProfit: number | null; // null when unbounded within the model
  maxLoss: number | null; // positive number, null when unbounded
  computedAt: number;
}
