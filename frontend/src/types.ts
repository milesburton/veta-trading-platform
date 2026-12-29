import type {
  AssetClass,
  OrderStatus as BackendOrderStatus,
  Desk,
  LiquidityFlag,
  OrderSide,
  PluginStrategy,
  Strategy,
} from "@shared/primitives";

export type { AssetClass, Desk, LiquidityFlag, OrderSide, Strategy } from "@shared/primitives";

export type MarketType = "lit" | "dark" | "otc";

export interface AssetDef {
  symbol: string;
  initialPrice: number;
  volatility: number;
  sector: string;
  dailyVolume?: number;
  marketCapB?: number;
  beta?: number;
  dividendYield?: number;
  peRatio?: number;
  float?: number;
  exchange?: string;
  currency?: string;
  isin?: string;
  ric?: string;
  bbgTicker?: string;
  name?: string;
  lotSize?: number;
  assetClass?: AssetClass;
}

export interface MarketPrices {
  [asset: string]: number;
}

export interface PriceHistory {
  [asset: string]: number[];
}

export interface OhlcCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface OrderBookLevel {
  price: number;
  size: number;
}

export interface OrderBookSnapshot {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  mid: number;
  ts: number;
}

export interface CandleHistory {
  [asset: string]: { "1m": OhlcCandle[]; "5m": OhlcCandle[] };
}

export type OrderStatus = BackendOrderStatus | "held";

export const ORDER_STATUS_DESCRIPTIONS: Record<OrderStatus, string> = {
  pending: "Received by OMS, awaiting routing to execution algo",
  working: "Routed to algo engine, actively slicing and executing in market",
  filled: "Fully executed",
  expired: "Time-in-force elapsed before full fill",
  rejected: "Refused by OMS or gateway (limit violation or auth failure)",
  cancelled: "Cancelled by kill switch",
  held: "Blocked by an active kill switch, submit disabled",
};

/** FIX Time In Force (tag 59). */
export type TimeInForce = "DAY" | "GTC" | "IOC" | "FOK" | "GTD";

/** Execution venue MIC code. */
export type VenueMIC =
  | "XNAS"
  | "XNYS"
  | "XCHI"
  | "ARCX"
  | "BATS"
  | "EDGX"
  | "IEX"
  | "MEMX"
  | "XLON"
  | "XHKG"
  | "XTSE"
  | "XASX"
  | "XPAR"
  | "XFRA"
  | "XCME"
  | "EBS"
  | "DARK1"
  | "RFQ";

export type InstrumentType = "equity" | "option" | "bond" | "fx" | "commodity";

export interface OptionSpec {
  optionType: "call" | "put";
  strike: number;
  expirySecs: number;
  premium?: number;
}

export interface LimitParams {
  strategy: "LIMIT";
}

export interface TwapParams {
  strategy: "TWAP";
  numSlices: number;
  participationCap: number;
}

export interface PovParams {
  strategy: "POV";
  participationRate: number;
  minSliceSize: number;
  maxSliceSize: number;
}

export interface VwapParams {
  strategy: "VWAP";
  maxDeviation: number;
  startOffsetSecs: number;
  endOffsetSecs: number;
}

export interface IcebergParams {
  strategy: "ICEBERG";
  visibleQty: number;
}

export interface SniperParams {
  strategy: "SNIPER";
  aggressionPct: number;
  maxVenues: number;
}

export interface ArrivalPriceParams {
  strategy: "ARRIVAL_PRICE";
  urgency: number;
  maxSlippageBps: number;
}

export interface IsParams {
  strategy: "IS";
  urgency: number;
  maxSlippageBps: number;
  minSlices: number;
  maxSlices: number;
}

export interface MomentumParams {
  strategy: "MOMENTUM";
  entryThresholdBps: number;
  maxTranches: number;
  shortEmaPeriod: number;
  longEmaPeriod: number;
  cooldownTicks: number;
}

export type AlgoParams =
  | LimitParams
  | TwapParams
  | PovParams
  | VwapParams
  | IcebergParams
  | SniperParams
  | ArrivalPriceParams
  | IsParams
  | MomentumParams
  | PluginAlgoParams;

/** Parameters for a strategy run by the algo host, validated against its catalogue entry (ADR 0019). */
export interface PluginAlgoParams {
  strategy: PluginStrategy;
  [key: string]: number | string;
}

export interface BondSpec {
  isin: string;
  symbol: string;
  description: string;
  couponRate: number;
  maturityDate: string;
  totalPeriods: number;
  periodsPerYear: number;
  faceValue: number;
  yieldAtOrder: number;
  creditRating: string;
}

export interface Trade {
  asset: string;
  side: OrderSide;
  quantity: number;
  limitPrice: number;
  expiresAt: number;
  algoParams: AlgoParams;
  instrumentType?: InstrumentType;
  optionSpec?: OptionSpec;
  bondSpec?: BondSpec;
}

export interface ChildOrder {
  id: string;
  parentId: string;
  asset: string;
  side: OrderSide;
  quantity: number;
  limitPrice: number;
  status: OrderStatus;
  filled: number;
  submittedAt: number;
  /** Average fill price for filled child orders. */
  avgFillPrice?: number;
  /** Market impact in basis points for this child execution. */
  marketImpactBps?: number;
  /** Which venue executed this child. */
  venue?: VenueMIC;
  /** Counterparty MPID (market participant ID) from the simulated exchange. */
  counterparty?: string;
  /** Whether this fill was maker (passive) or taker (aggressive). */
  liquidityFlag?: LiquidityFlag;
  /** Commission charged in USD. */
  commissionUSD?: number;
  /** Settlement date as ISO date string (T+1 for US equities). */
  settlementDate?: string;
  /** Set when the child rests on the venue at its limit price until this time (ADR 0018). */
  restsUntil?: number;
}

export interface OrderRecord {
  id: string;
  submittedAt: number;
  asset: string;
  side: OrderSide;
  quantity: number;
  limitPrice: number;
  expiresAt: number;
  strategy: Strategy;
  status: OrderStatus;
  filled: number;
  algoParams: AlgoParams;
  children: ChildOrder[];
  /** FIX Time In Force for this order. Derived from expiresAt duration. */
  timeInForce?: TimeInForce;
  /** Destination venue (may differ from execution venue after smart routing). */
  destinationVenue?: VenueMIC;
  /** Weighted average fill price across all child executions. */
  avgFillPrice?: number;
  /** Total commission charged in USD (sum of child commissions). */
  totalCommissionUSD?: number;
  /** Total market impact cost in USD. */
  marketImpactUSD?: number;
  /** Client account identifier (from order ticket). */
  accountId?: string;
  /** Executing broker / prime broker identifier. */
  brokerId?: string;
  /** Settlement date (set when status transitions to filled). */
  settlementDate?: string;
  /** Client order notes / free text. */
  notes?: string;
  userId?: string;
  instrumentType?: InstrumentType;
  optionSpec?: OptionSpec;
  bondSpec?: BondSpec;
  desk?: Desk;
  marketType?: MarketType;
}

export type ObsEventType =
  | "orders.new"
  | "orders.submitted"
  | "orders.routed"
  | "orders.child"
  | "orders.filled"
  | "orders.expired"
  | "orders.rejected"
  | "orders.cancelled"
  | "orders.held"
  | "algo.heartbeat"
  | "fix.execution"
  | "child_created"
  | "order_submitted"
  | "news.feed"
  | "news.signal"
  | "market.features"
  | "market.signals"
  | "market.recommendations";

export interface OrderFillPayload {
  asset: string;
  side: OrderSide;
  filledQty: number;
  avgFillPrice: number;
  venue: string;
  counterparty: string;
  liquidityFlag: LiquidityFlag;
  commissionUSD: number;
  marketImpactBps: number;
  orderId?: string;
  childId?: string;
  parentOrderId?: string;
  algo?: string;
  ts?: number;
}

export interface ObsEvent {
  type: ObsEventType | (string & Record<never, never>);
  ts?: number;
  payload?: Record<string, unknown>;
}

export type ServiceState = "ok" | "warn" | "error" | "unknown" | "starting" | "standby";

export interface ServiceHealth {
  name: string;
  url: string;
  link?: string;
  optional?: boolean;
  alertOnDeployments?: readonly string[];
  tier?: number;
  state: ServiceState;
  version: string;
  meta: Record<string, unknown>;
  lastChecked: number | null;
}
