/**
 * Shared TypeScript types for the Analytics service.
 */

export type OptionType = "call" | "put";

export interface Greeks {
  delta: number;
  gamma: number;
  theta: number; // per-day decay
  vega: number; // per 1% vol move
  rho: number; // per 1% rate move
}

export interface OptionQuoteRequest {
  symbol: string;
  optionType: OptionType;
  strike: number; // option strike price
  expirySecs: number; // seconds to expiry
  riskFreeRate?: number; // annual, default 0.05
}

export interface OptionQuoteResponse {
  symbol: string;
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  spotPrice: number;
  impliedVol: number; // annualised σ used in calculation
  price: number; // theoretical option price
  greeks: Greeks;
  computedAt: number; // unix ms
}

export interface ScenarioCell {
  spotPct: number;
  volPct: number;
  optionPrice: number;
  pnl: number; // vs baseline price (no shock)
  pnlPct: number;
  // Monte Carlo distribution for this cell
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
  spotShocks: number[]; // e.g. [-0.20, -0.10, 0, 0.10, 0.20]
  volShocks: number[]; // e.g. [-0.20, -0.10, 0, 0.10, 0.20]
  timeDays?: number; // fixed time elapsed for all cells (default 0)
  paths?: number; // Monte Carlo paths per cell (default 1000)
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
  cells: ScenarioCell[][]; // [spotShockIndex][volShockIndex]
  computedAt: number;
}

export type SignalStrength = "STRONG_BUY" | "BUY" | "NEUTRAL" | "SELL" | "STRONG_SELL";

/** @deprecated Use string[] in Recommendation.reasons, kept only for type compat. */

export interface SignalInput {
  score: number; // -1 to +1 from intelligence pipeline
  direction: "long" | "short" | "neutral";
  confidence: number; // 0 to 1
  factors: { name: string; weight: number; contribution: number }[];
}

export interface Recommendation {
  optionType: OptionType;
  strike: number;
  expirySecs: number;
  price: number;
  score: number; // -100 to +100
  signalStrength: SignalStrength;
  reasons: string[]; // rule codes + factor names
  greeks: Greeks;
  impliedVol: number;
  // Signal-driven scoring fields (undefined when scoringMode is "rule-based")
  scoringMode: "rule-based" | "signal-driven";
  signalScore?: number;
  signalConfidence?: number;
  signalDirection?: string;
  topFactors?: { name: string; contribution: number }[];
}

export interface RecommendationRequest {
  symbol: string;
  riskFreeRate?: number;
  strikes?: number[]; // if omitted, auto-generate ±5 strikes around ATM
  expiries?: number[]; // seconds to expiry; if omitted, [7, 14, 30, 60, 90] days
  signal?: SignalInput; // optional: include for signal-driven scoring
}

export interface RecommendationResponse {
  symbol: string;
  spotPrice: number;
  impliedVol: number;
  recommendations: Recommendation[];
  computedAt: number;
}

export interface VolProfileSample {
  ts: number; // unix ms (candle timestamp)
  vol: number; // annualised EWMA vol at this bar
}

export interface VolProfileResponse {
  symbol: string;
  spotPrice: number | null;
  ewmaVol: number; // current EWMA vol (last bar)
  rollingVol: number; // simple rolling std-dev vol (for reference)
  series: VolProfileSample[];
  computedAt: number;
}

export interface BondPriceRequest {
  face?: number; // face value, default 1000
  couponRate: number; // annual coupon rate e.g. 0.05
  periodsPerYear?: number; // coupon frequency, default 2 (semi-annual)
  totalPeriods: number; // total coupon periods e.g. 20 = 10yr semi-annual
  yieldAnnual: number; // current yield (continuous compounding)
}

export interface BondPriceResponse {
  price: number;
  yieldAnnual: number;
  modifiedDuration: number;
  convexity: number;
  dv01: number; // dollar value of 1bp
  cashFlows: { t: number; cf: number; pv: number }[];
  computedAt: number;
}

export interface NelsonSiegelParams {
  beta0: number; // long-run level
  beta1: number; // slope
  beta2: number; // curvature
  lambda: number; // time constant (years)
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
  moneyness: number; // K / S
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
  /** Swaptions only. Bermudan: expiryYears is the first exercise date, tenorYears runs from it. */
  exercise?: RateOptionExercise; // default european
  exerciseEveryYears?: number; // Bermudan exercise frequency: 0.5 or 1 (default)
  curve?: Partial<NelsonSiegelParams>;
}

export type RateOptionExercise = "european" | "bermudan";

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
  exercise: RateOptionExercise;
  bermudan?: BermudanDetail;
  computedAt: number;
}

/** How a Bermudan was priced: see backend/src/analytics/bermudan.ts. */
export interface BermudanDetail {
  exerciseDates: number[]; // years from today
  everyYears: number;
  europeanPrice: number; // the first-date European at the quoted vol
  switchPremium: number; // Bermudan less that European
  hwSigma: number; // calibrated Hull-White short-rate vol
  meanReversion: number;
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
