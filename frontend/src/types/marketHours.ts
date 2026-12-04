import type { MarketPhase } from "@veta/frontend/domain/market/marketSession.ts";

export type MarketHoursAssetClass = "equity" | "fx" | "commodity" | "bond";

export interface AssetClassMarketHours {
  calendarLabel: string;
  isOpen: boolean;
  phase: string;
  phaseCode?: MarketPhase;
  allowOutOfHoursOverride: boolean;
}

export interface MarketHoursConfig {
  assetClasses: Record<MarketHoursAssetClass, AssetClassMarketHours>;
}

export type MarketSessionKind =
  | "pre-market"
  | "pre-open"
  | "regular"
  | "after-hours"
  | "halted"
  | "closed";

export interface MarketSessionSummary {
  kind: MarketSessionKind;
  label: string;
  simTicking: boolean;
}
