/**
 * Clearing of rates swaps: checks a submission from the rfq service, novates it into a cleared
 * swap and works out its initial margin. See platform/post-trade-ccp in the docs.
 */

import { computeSwapInitialMargin } from "./margin-math.ts";

export interface SwapSubmission {
  tradeId: string;
  userId: string;
  counterparty: string;
  description: string;
  currency: string;
  swap: {
    notional: number;
    tenorYears: number;
    startYears: number;
    fixedRate: number;
    direction: string;
  };
  dv01: number;
  pv: number;
  ts: number;
}

export interface ClearedSwap {
  ccpTradeId: string;
  tradeId: string;
  userId: string;
  originalCounterparty: string;
  description: string;
  currency: string;
  notional: number;
  dv01: number;
  initialMargin: number;
  clearedAt: number;
  terminatedAt?: number;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const SUBMISSION_CHECKS: ((s: Partial<SwapSubmission>) => string | null)[] = [
  (s) => (typeof s.tradeId === "string" && s.tradeId ? null : "tradeId is required"),
  (s) => (typeof s.userId === "string" && s.userId ? null : "userId is required"),
  (s) =>
    finite(s.swap?.notional) && s.swap.notional > 0 ? null : "swap notional must be positive",
  (s) => (finite(s.dv01) ? null : "dv01 is required"),
];

/** Why a submission can't be cleared, or null when it can. */
export const submissionProblem = (s: Partial<SwapSubmission>): string | null =>
  SUBMISSION_CHECKS.reduce<string | null>((p, check) => p ?? check(s), null);

/** The CCP's side of a submitted swap: a cleared trade facing VETA-CCP, with its initial margin. */
export const clearedSwap = (s: SwapSubmission, ccpTradeId: string, now: number): ClearedSwap => ({
  ccpTradeId,
  tradeId: s.tradeId,
  userId: s.userId,
  originalCounterparty: s.counterparty,
  description: s.description,
  currency: s.currency,
  notional: s.swap.notional,
  dv01: s.dv01,
  initialMargin: computeSwapInitialMargin(s.dv01),
  clearedAt: now,
});
