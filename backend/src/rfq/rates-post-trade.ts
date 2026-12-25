/**
 * Post-trade for the rates book: confirmations, clearing of swaps at the CCP and the payments a
 * trade owes or is owed. Pure functions over a trade; see platform/rates-post-trade in the docs.
 */

import {
  RATE_INDICES,
  type RatesProduct,
  type SwapTerms,
  type TradeSide,
} from "./rates-products.ts";

export const CCP_NAME = "VETA-CCP";
const DAY_MS = 86_400_000;

export interface Confirmation {
  status: "issued" | "affirmed";
  issuedAt: number;
  affirmedAt?: number;
  affirmedBy?: string;
}

export interface Clearing {
  status: "pending" | "cleared" | "rejected" | "terminated";
  ccp: string;
  submittedAt: number;
  ccpTradeId?: string;
  initialMargin?: number;
  clearedAt?: number;
  reason?: string;
}

/** A payment on our side: positive when we receive it, negative when we pay. */
export interface Settlement {
  id: string;
  kind: "premium" | "exercise-cash";
  amount: number;
  currency: string;
  payDate: string;
  status: "pending" | "settled";
  settledAt?: number;
}

export interface TradeEvent {
  at: number;
  type: string;
  detail: string;
}

/** The post-trade fields a booked trade carries. */
export interface PostTrade {
  confirmation: Confirmation;
  clearing?: Clearing;
  settlements: Settlement[];
  events: TradeEvent[];
}

/** What booking knows about a trade when post-trade starts. */
export interface Booked {
  tradeId: string;
  product: RatesProduct;
  side: TradeSide;
  bookedPv: number;
  bookedAt: number;
  rfqId?: string;
  hedgeFor?: string;
  exercisedFrom?: string;
}

const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Adds business days (weekends only; no currency holiday calendars) and returns the date. */
export function addBusinessDays(fromMs: number, days: number): string {
  let ms = Date.parse(`${isoDate(fromMs)}T00:00:00Z`);
  for (let added = 0; added < days;) {
    ms += DAY_MS;
    const dow = new Date(ms).getUTCDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return isoDate(ms);
}

export const currencyOf = (product: RatesProduct): string => RATE_INDICES[product.index].currency;

/** Spot date: the index's spot lag in business days after `ms`. */
export const spotDate = (product: RatesProduct, ms: number): string =>
  addBusinessDays(ms, RATE_INDICES[product.index].spotLagDays);

/** Trades matched electronically (an RFQ fill, an exercise or a hedge on a venue) are affirmed. */
const electronic = (t: Booked): string | null =>
  t.rfqId ? "electronic match" : t.hedgeFor || t.exercisedFrom ? "electronic match" : null;

function confirmationFor(t: Booked): Confirmation {
  const by = electronic(t);
  return by
    ? { status: "affirmed", issuedAt: t.bookedAt, affirmedAt: t.bookedAt, affirmedBy: by }
    : { status: "issued", issuedAt: t.bookedAt };
}

/** Options pay their premium on the spot date; at-par swaps have no upfront payment. */
function premiumSettlement(t: Booked): Settlement[] {
  if (t.product.type === "irs" || t.exercisedFrom || t.bookedPv === 0) return [];
  return [
    {
      id: `${t.tradeId}-PREM`,
      kind: "premium",
      amount: -t.bookedPv,
      currency: currencyOf(t.product),
      payDate: spotDate(t.product, t.bookedAt),
      status: "pending",
    },
  ];
}

const event = (at: number, type: string, detail: string): TradeEvent => ({ at, type, detail });

function bookingEvents(t: Booked, c: Confirmation): TradeEvent[] {
  const events = [
    event(
      t.bookedAt,
      "booked",
      t.exercisedFrom ? `exercise of ${t.exercisedFrom}` : "trade booked"
    ),
  ];
  events.push(
    c.status === "affirmed"
      ? event(t.bookedAt, "confirmation", `confirmation affirmed (${c.affirmedBy})`)
      : event(t.bookedAt, "confirmation", "confirmation issued, awaiting affirmation")
  );
  if (t.product.type === "irs")
    events.push(event(t.bookedAt, "clearing", `submitted to ${CCP_NAME}`));
  return events;
}

/** The post-trade state of a newly booked trade. Swaps are submitted for clearing. */
export function postTradeFor(t: Booked): PostTrade {
  const confirmation = confirmationFor(t);
  return {
    confirmation,
    ...(t.product.type === "irs"
      ? { clearing: { status: "pending", ccp: CCP_NAME, submittedAt: t.bookedAt } }
      : {}),
    settlements: premiumSettlement(t),
    events: bookingEvents(t, confirmation),
  };
}

export interface WithPostTrade extends Partial<PostTrade> {
  tradeId: string;
  product: RatesProduct;
}

export const withEvent = <T extends WithPostTrade>(
  t: T,
  at: number,
  type: string,
  detail: string
): T => ({
  ...t,
  events: [...(t.events ?? []), event(at, type, detail)],
});

/** Affirms an issued confirmation; null when it is already affirmed. */
export function affirm<T extends WithPostTrade>(t: T, by: string, at: number): T | null {
  if (t.confirmation?.status !== "issued") return null;
  return withEvent(
    {
      ...t,
      confirmation: { ...t.confirmation, status: "affirmed", affirmedAt: at, affirmedBy: by },
    },
    at,
    "confirmation",
    `confirmation affirmed by ${by}`
  );
}

/** What the CCP needs to clear a swap. */
export interface ClearingSubmission {
  tradeId: string;
  userId: string;
  counterparty: string;
  description: string;
  index: string;
  currency: string;
  swap: SwapTerms;
  dv01: number;
  pv: number;
  ts: number;
}

export interface ClearingResult {
  tradeId: string;
  status: "cleared" | "rejected" | "terminated";
  ccpTradeId?: string;
  initialMargin?: number;
  reason?: string;
  ts: number;
}

const RESULT_TEXT: Record<ClearingResult["status"], (r: ClearingResult) => string> = {
  cleared: (r) =>
    `cleared at ${CCP_NAME} as ${r.ccpTradeId}, initial margin ${Math.round(r.initialMargin ?? 0)}`,
  rejected: (r) => `rejected by ${CCP_NAME}: ${r.reason ?? "no reason given"}`,
  terminated: (r) => `terminated at ${CCP_NAME}: ${r.reason ?? "matured"}`,
};

const definedOnly = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Records the CCP's answer on the trade; null when the trade has no clearing to update. */
export function applyClearingResult<T extends WithPostTrade>(t: T, r: ClearingResult): T | null {
  if (!t.clearing) return null;
  const { status, ccpTradeId, initialMargin, reason } = r;
  const clearedAt = status === "cleared" ? r.ts : undefined;
  const clearing: Clearing = {
    ...t.clearing,
    ...definedOnly({ status, ccpTradeId, initialMargin, reason, clearedAt }),
  };
  return withEvent({ ...t, clearing }, r.ts, "clearing", RESULT_TEXT[r.status](r));
}

/** Settles every pending payment due on or before `asOf`; null when nothing was due. */
export function settleDue<T extends WithPostTrade>(t: T, asOf: number): T | null {
  const today = isoDate(asOf);
  const all = t.settlements ?? [];
  const due = all.filter((s) => s.status === "pending" && s.payDate <= today);
  if (due.length === 0) return null;
  const ids = new Set(due.map((s) => s.id));
  const settlements = all.map((s) =>
    ids.has(s.id) ? { ...s, status: "settled" as const, settledAt: asOf } : s
  );
  return due.reduce(
    (acc, s) =>
      withEvent(
        acc,
        asOf,
        "settlement",
        `${s.kind} ${s.amount >= 0 ? "received" : "paid"}: ${s.currency} ${Math.abs(s.amount).toFixed(2)}`
      ),
    { ...t, settlements }
  );
}
