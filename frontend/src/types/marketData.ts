/**
 * Market data types, mirrored from backend/src/market-data/market-data-service.ts
 */

export interface DataSource {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  requiresApiKey: boolean;
  apiKeyConfigured: boolean;
  /** false when the feed has been globally paused by an admin */
  active: boolean;
  mode?: "polling" | "streaming";
  pollIntervalMs?: number;
}

export interface OverridesResponse {
  overrides: Record<string, string>;
}

export type RealSignalCategory =
  | "earnings"
  | "acquisition"
  | "regulatory"
  | "management"
  | "disclosure";

export interface RealSignal {
  id: string;
  category: RealSignalCategory;
  symbol: string;
  headline: string;
  source: "finnhub" | "edgar";
  filingUrl?: string;
  filedAt: number;
  ts: number;
}
