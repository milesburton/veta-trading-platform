/**
 * The rates book's lifecycle sweep: options exercised or expired at expiry, swaps matured,
 * payments settled on their pay date and clearing resubmitted. See platform/rates-post-trade.
 */

import { type RatesTrade, withPostTrade } from "./rates-book.ts";
import { currencyOf, settleDue, spotDate, withEvent } from "./rates-post-trade.ts";
import {
  describeProduct,
  type OptionTerms,
  type Pricer,
  RATE_INDICES,
  type RatesProduct,
  type SwapTerms,
} from "./rates-products.ts";
import type { RfqStoreOps } from "./rfq-store.ts";

const YEAR_MS = 365 * 24 * 3_600_000;
const DEFAULT_NOTIONAL = 10_000_000;
/** A swap still pending clearing after this long is submitted again. */
export const CLEARING_RETRY_MS = 60_000;

export interface LifecycleContext {
  store: RfqStoreOps<RatesTrade>;
  pricer: Pricer;
  nextId: () => string;
  /** A swap booked by physical exercise, to be submitted for clearing. */
  onBooked?: (trades: RatesTrade[]) => Promise<void>;
  /** A swap pending clearing for too long, to be submitted again. */
  resubmit?: (trade: RatesTrade) => Promise<void>;
  /** A cleared swap that matured, so the CCP can release its margin. */
  onMatured?: (trade: RatesTrade) => Promise<void>;
}

export interface LifecycleSummary {
  asOf: number;
  exercised: string[];
  expired: string[];
  matured: string[];
  settled: string[];
  resubmitted: string[];
  booked: string[];
}

const RUNS_DOWN_TENOR = new Set(["cap", "floor", "capfloor"]);

const termsOf = (p: Exclude<RatesProduct, { type: "irs" }>) =>
  p.type === "option"
    ? { kind: p.option.instrument, ...p.option }
    : { kind: p.strategy.family, ...p.strategy };

/** When a trade's term ends: expiry for options, maturity for swaps, caps and floors. */
export function endAt(t: RatesTrade): number {
  if (t.product.type === "irs") {
    return t.bookedAt + (t.product.swap.startYears + t.product.swap.tenorYears) * YEAR_MS;
  }
  const terms = termsOf(t.product);
  const years = RUNS_DOWN_TENOR.has(terms.kind) ? terms.tenorYears : Number(terms.expiryYears);
  return t.bookedAt + years * YEAR_MS;
}

type Swaption = RatesTrade & { product: Extract<RatesProduct, { type: "option" }> };

const isSwaption = (t: RatesTrade): t is Swaption =>
  t.product.type === "option" && t.product.option.instrument === "swaption";

/** The underlying swap from expiry, on our side: the holder of a payer pays fixed. */
export function underlyingSwap(t: Swaption): SwapTerms {
  const o: OptionTerms = t.product.option;
  const weReceive = (o.side === "receiver") === (t.side === "buy");
  return {
    startYears: 0,
    tenorYears: o.tenorYears,
    fixedRate: o.strike,
    direction: weReceive ? "receive-fixed" : "pay-fixed",
    notional: Number(o.notional ?? DEFAULT_NOTIONAL),
  };
}

const pctText = (r: number): string => `${(r * 100).toFixed(3)}%`;

interface Expiry {
  swap: SwapTerms;
  pv: number; // our side
  parRate: number;
  exercise: boolean;
}

async function expiryOf(pricer: Pricer, t: Swaption): Promise<Expiry> {
  const swap = underlyingSwap(t);
  const fixedFrequency = RATE_INDICES[t.product.index].fixedFrequency;
  const { pv, parRate } = await pricer.swap({ ...swap, fixedFrequency });
  const holderPv = t.side === "buy" ? pv : -pv;
  return { swap, pv, parRate, exercise: holderPv > 0 };
}

const swapTradeFrom = (t: Swaption, e: Expiry, tradeId: string, asOf: number): RatesTrade => {
  const product: RatesProduct = { type: "irs", index: t.product.index, swap: e.swap };
  return withPostTrade({
    tradeId,
    state: "LIVE",
    product,
    side: "buy",
    description: describeProduct(product, "buy"),
    counterparty: t.counterparty,
    book: "RATES-SWAPS",
    traderId: t.traderId,
    bookedAt: asOf,
    bookedPv: e.pv,
    premium: e.parRate,
    premiumUnit: "rate",
    exercisedFrom: t.tradeId,
    ts: asOf,
  });
};

const exerciseRecord = (e: Expiry, asOf: number, underlyingTradeId?: string) => ({
  decision: e.exercise ? ("exercised" as const) : ("expired" as const),
  at: asOf,
  underlyingRate: e.parRate,
  intrinsic: e.exercise ? e.pv : 0,
  ...(underlyingTradeId ? { underlyingTradeId } : {}),
});

function expired(t: Swaption, e: Expiry, asOf: number): RatesTrade {
  const detail = `expired out of the money: underlying ${pctText(e.parRate)} vs strike ${pctText(t.product.option.strike)}`;
  return withEvent(
    { ...t, state: "EXPIRED", exercise: exerciseRecord(e, asOf), ts: asOf },
    asOf,
    "expiry",
    detail
  );
}

function cashExercise(t: Swaption, e: Expiry, asOf: number): RatesTrade {
  const cash = {
    id: `${t.tradeId}-EXCASH`,
    kind: "exercise-cash" as const,
    amount: e.pv,
    currency: currencyOf(t.product),
    payDate: spotDate(t.product, asOf),
    status: "pending" as const,
  };
  const next = { ...t, state: "EXERCISED" as const, exercise: exerciseRecord(e, asOf), ts: asOf };
  const detail = `exercised for cash at ${pctText(e.parRate)}: ${cash.currency} ${e.pv.toFixed(2)} due ${cash.payDate}`;
  return withEvent(
    { ...next, settlements: [...(t.settlements ?? []), cash] },
    asOf,
    "exercise",
    detail
  );
}

async function physicalExercise(
  ctx: LifecycleContext,
  t: Swaption,
  e: Expiry,
  asOf: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  const swap = swapTradeFrom(t, e, ctx.nextId(), asOf);
  await ctx.store.set(swap.tradeId, swap);
  await ctx.onBooked?.([swap]);
  summary.booked.push(swap.tradeId);
  const next = {
    ...t,
    state: "EXERCISED" as const,
    exercise: exerciseRecord(e, asOf, swap.tradeId),
    ts: asOf,
  };
  return withEvent(
    next,
    asOf,
    "exercise",
    `exercised into ${swap.tradeId} at ${pctText(e.parRate)}`
  );
}

async function swaptionAtExpiry(
  ctx: LifecycleContext,
  t: Swaption,
  asOf: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  const e = await expiryOf(ctx.pricer, t);
  if (!e.exercise) {
    summary.expired.push(t.tradeId);
    return expired(t, e, asOf);
  }
  summary.exercised.push(t.tradeId);
  return t.product.settlement === "cash"
    ? cashExercise(t, e, asOf)
    : physicalExercise(ctx, t, e, asOf, summary);
}

async function matured(ctx: LifecycleContext, t: RatesTrade, asOf: number): Promise<RatesTrade> {
  const next = withEvent(
    { ...t, state: "MATURED" as const, ts: asOf },
    asOf,
    "maturity",
    "swap matured"
  );
  if (t.clearing?.status === "cleared") await ctx.onMatured?.(next);
  return next;
}

/** Caps, floors, bond options and strategies end without a modelled settlement. */
function endedUnsettled(t: RatesTrade, asOf: number): RatesTrade {
  return withEvent(
    { ...t, state: "EXPIRED" as const, ts: asOf },
    asOf,
    "expiry",
    "reached the end of its term"
  );
}

async function endOfTerm(
  ctx: LifecycleContext,
  t: RatesTrade,
  asOf: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  if (isSwaption(t)) return swaptionAtExpiry(ctx, t, asOf, summary);
  if (t.product.type === "irs") {
    summary.matured.push(t.tradeId);
    return matured(ctx, t, asOf);
  }
  summary.expired.push(t.tradeId);
  return endedUnsettled(t, asOf);
}

const isDue = (t: RatesTrade, asOf: number): boolean => t.state === "LIVE" && endAt(t) <= asOf;

const needsResubmit = (t: RatesTrade, asOf: number): boolean =>
  t.state === "LIVE" &&
  t.clearing?.status === "pending" &&
  asOf - t.clearing.submittedAt >= CLEARING_RETRY_MS;

function settled(t: RatesTrade, asOf: number, summary: LifecycleSummary): RatesTrade {
  const next = settleDue(t, asOf);
  if (!next) return t;
  summary.settled.push(t.tradeId);
  return next;
}

async function resubmitIfStuck(
  ctx: LifecycleContext,
  t: RatesTrade,
  asOf: number,
  summary: LifecycleSummary
): Promise<void> {
  if (!needsResubmit(t, asOf)) return;
  await ctx.resubmit?.(t);
  summary.resubmitted.push(t.tradeId);
}

async function sweepTrade(
  ctx: LifecycleContext,
  t: RatesTrade,
  asOf: number,
  summary: LifecycleSummary
): Promise<void> {
  const ended = isDue(t, asOf) ? await endOfTerm(ctx, t, asOf, summary) : t;
  const next = settled(ended, asOf, summary);
  if (next !== t) await ctx.store.set(t.tradeId, next);
  await resubmitIfStuck(ctx, next, asOf, summary);
}

/** Runs the lifecycle for every trade as of `asOf`, one trade at a time. */
export async function runLifecycle(ctx: LifecycleContext, asOf: number): Promise<LifecycleSummary> {
  const summary: LifecycleSummary = {
    asOf,
    exercised: [],
    expired: [],
    matured: [],
    settled: [],
    resubmitted: [],
    booked: [],
  };
  const trades = (await ctx.store.values()).sort((a, b) => a.bookedAt - b.bookedAt);
  for (const t of trades) {
    await sweepTrade(ctx, t, asOf, summary);
  }
  return summary;
}
