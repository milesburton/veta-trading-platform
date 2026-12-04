import type { MarketPhase } from "@veta/frontend/domain/market/marketSession.ts";
import type { MarketHoursConfig } from "@veta/frontend/store/gatewayApi.ts";

export type MarketSessionKind = "pre-open" | "regular" | "halted" | "closed";

export interface MarketSessionSummary {
  kind: MarketSessionKind;
  label: string;
  simTicking: boolean;
}

const KIND_BY_PHASE: Record<MarketPhase, MarketSessionKind> = {
  PRE_OPEN: "pre-open",
  OPENING_AUCTION: "regular",
  CONTINUOUS: "regular",
  CLOSING_AUCTION: "regular",
  HALTED: "halted",
  CLOSED: "closed",
};

const LABELS: Record<MarketSessionKind, string> = {
  "pre-open": "Pre-open",
  regular: "Regular hours",
  halted: "Halted",
  closed: "Closed",
};

/** Session of the US equity market, the headline session for the header badge. */
export function equitySession(config: MarketHoursConfig): MarketSessionSummary {
  const { phaseCode, isOpen, allowOutOfHoursOverride } = config.assetClasses.equity;
  const kind = phaseCode ? KIND_BY_PHASE[phaseCode] : isOpen ? "regular" : "closed";
  return {
    kind,
    label: LABELS[kind],
    simTicking: allowOutOfHoursOverride && kind !== "regular",
  };
}
