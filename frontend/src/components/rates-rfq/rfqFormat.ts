import type { Kind } from "@veta/frontend/components/rates-book/ProductTerms.tsx";
import type { QuoteBasis, QuoteStatus, RatesRfq, RfqState } from "@veta/frontend/types/ratesRfq.ts";

export const BASIS_LABELS: Record<QuoteBasis, string> = {
  premium: "Premium",
  "black-vol": "Black vol",
  "normal-vol": "Normal vol",
  rate: "Swap rate",
};

/** Which bases each product can be quoted on (as the rfq service allows; normal vol needs a swaption). */
export const BASES: Record<Kind, QuoteBasis[]> = {
  irs: ["rate"],
  swaption: ["premium", "black-vol", "normal-vol"],
  cap: ["premium", "black-vol"],
  floor: ["premium", "black-vol"],
  "bond-option": ["premium", "black-vol"],
  strategy: ["premium"],
};

const DECIMALS: Record<QuoteBasis, number> = {
  premium: 2,
  "black-vol": 2,
  "normal-vol": 2,
  rate: 4,
};

export const level = (n: number | undefined, basis: QuoteBasis): string =>
  n === undefined ? "–" : n.toFixed(DECIMALS[basis]);

export const secondsLeft = (rfq: RatesRfq, now: number): number =>
  Math.max(0, Math.ceil((rfq.expiresAt - now) / 1_000));

export const STATE_CLASS: Record<RfqState, string> = {
  QUOTING: "bg-blue-900/50 text-blue-300",
  EXECUTED: "bg-emerald-900/50 text-emerald-300",
  PASSED: "bg-panel text-muted",
  EXPIRED: "bg-amber-900/40 text-amber-300",
};

export const STATUS_CLASS: Record<QuoteStatus, string> = {
  PENDING: "text-muted",
  QUOTED: "text-blue-300",
  DECLINED: "text-muted",
  COUNTERED: "text-amber-300",
  DONE: "text-emerald-400",
  DONE_AWAY: "text-muted",
  NOT_DONE: "text-muted",
};

export const STATUS_LABELS: Record<QuoteStatus, string> = {
  PENDING: "Pricing…",
  QUOTED: "Quoted",
  DECLINED: "Declined",
  COUNTERED: "Countered",
  DONE: "Done",
  DONE_AWAY: "Done away",
  NOT_DONE: "Not done",
};

export const sideLabel = (rfq: RatesRfq): string =>
  rfq.side ? `Client ${rfq.side === "buy" ? "buys" : "sells"}` : "Two-way";

export const BUTTON =
  "rounded px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed";
