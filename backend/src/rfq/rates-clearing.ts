/**
 * The rfq service's side of swap clearing: what it sends the CCP on rates.clearing.submit and
 * rates.clearing.terminate, and how it records rates.clearing.result. See platform/rates-post-trade.
 */

import type { RatesTrade } from "./rates-book.ts";
import {
  applyClearingResult,
  type ClearingResult,
  type ClearingSubmission,
  currencyOf,
} from "./rates-post-trade.ts";
import { markProduct, type Pricer, RATE_INDICES } from "./rates-products.ts";
import type { RfqStoreOps } from "./rfq-store.ts";

export const CLEARING_TOPICS = {
  submit: "rates.clearing.submit",
  result: "rates.clearing.result",
  terminate: "rates.clearing.terminate",
} as const;

/** The submission for a swap pending clearing, priced today; null for anything else. */
export async function clearingSubmission(
  pricer: Pricer,
  t: RatesTrade,
  now: number
): Promise<ClearingSubmission | null> {
  if (t.product.type !== "irs" || t.clearing?.status !== "pending") return null;
  const mark = await markProduct(pricer, t.product);
  return {
    tradeId: t.tradeId,
    userId: t.traderId,
    counterparty: t.counterparty,
    description: t.description,
    index: RATE_INDICES[t.product.index].label,
    currency: currencyOf(t.product),
    swap: t.product.swap,
    dv01: mark.dv01,
    pv: mark.pv,
    ts: now,
  };
}

export interface ClearingTermination {
  tradeId: string;
  ccpTradeId: string;
  userId: string;
  reason: string;
  ts: number;
}

export const terminationFor = (
  t: RatesTrade,
  reason: string,
  now: number
): ClearingTermination | null =>
  t.clearing?.ccpTradeId
    ? { tradeId: t.tradeId, ccpTradeId: t.clearing.ccpTradeId, userId: t.traderId, reason, ts: now }
    : null;

const isResult = (raw: unknown): raw is ClearingResult =>
  typeof raw === "object" && raw !== null && typeof (raw as ClearingResult).tradeId === "string";

/** Records a rates.clearing.result on its trade; unknown trades and bad messages are ignored. */
export async function recordClearingResult(
  store: RfqStoreOps<RatesTrade>,
  raw: unknown
): Promise<void> {
  if (!isResult(raw)) return;
  const trade = await store.get(raw.tradeId);
  const next = trade ? applyClearingResult(trade, raw) : null;
  if (next) await store.set(raw.tradeId, next);
}
