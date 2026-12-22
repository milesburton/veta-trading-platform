export type OrderSide = "BUY" | "SELL";

const CORE_STRATEGIES = [
  "LIMIT",
  "TWAP",
  "POV",
  "VWAP",
  "ICEBERG",
  "SNIPER",
  "ARRIVAL_PRICE",
  "IS",
  "MOMENTUM",
] as const;

// Strategies run as plugins inside the algo-host service (ADR 0019).
export const PLUGIN_STRATEGIES = [
  "PEG",
  "STOP",
  "TRAILING_STOP",
  "ADAPTIVE",
  "CLOSE",
  "OPEN",
  "LIQUIDITY_SEEKING",
  "LADDER",
  "MEAN_REVERSION",
  "BREAKOUT",
  "VWAP_REVERSION",
  "EVENT_DRIVEN",
  "SENTIMENT",
  "MARKET_MAKER",
  "BRACKET",
  "OCO",
  "PAIRS",
  "BASKET",
] as const;

export const STRATEGIES = [...CORE_STRATEGIES, ...PLUGIN_STRATEGIES] as const;

export type Strategy = (typeof STRATEGIES)[number];

export type CoreStrategy = (typeof CORE_STRATEGIES)[number];

export type PluginStrategy = (typeof PLUGIN_STRATEGIES)[number];

export type Desk = "equity" | "fi" | "derivatives" | "fx" | "commodities";

export type AssetClass = "equity" | "fx" | "commodity" | "bond";

export type OrderStatus = "pending" | "working" | "filled" | "expired" | "rejected" | "cancelled";

export type LiquidityFlag = "MAKER" | "TAKER" | "CROSS";
