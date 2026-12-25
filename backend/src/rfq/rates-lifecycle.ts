/**
 * The rates book's lifecycle sweep: options exercised or expired at expiry (Bermudans decided on
 * each exercise date), swaps matured, payments settled on their pay date and clearing resubmitted.
 * See platform/rates-post-trade.
 */

import { type RatesTrade, withPostTrade } from "./rates-book.ts";
import { currencyOf, settleDue, spotDate, withEvent } from "./rates-post-trade.ts";
import {
  bermudanSchedule,
  describeProduct,
  isBermudan,
  markProduct,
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
  held: string[]; // Bermudans not exercised on a date, with dates still to come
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
export function underlyingSwap(t: Swaption, tenorYears = t.product.option.tenorYears): SwapTerms {
  const o: OptionTerms = t.product.option;
  const weReceive = (o.side === "receiver") === (t.side === "buy");
  return {
    startYears: 0,
    tenorYears,
    fixedRate: o.strike,
    direction: weReceive ? "receive-fixed" : "pay-fixed",
    notional: Number(o.notional ?? DEFAULT_NOTIONAL),
  };
}

const pctText = (r: number): string => `${(r * 100).toFixed(3)}%`;

interface Expiry {
  swap: SwapTerms;
  pv: number; // our side
  holderPv: number; // the option holder's side
  parRate: number;
  exercise: boolean;
}

async function expiryOf(pricer: Pricer, t: Swaption, tenorYears?: number): Promise<Expiry> {
  const swap = underlyingSwap(t, tenorYears);
  const fixedFrequency = RATE_INDICES[t.product.index].fixedFrequency;
  const { pv, parRate } = await pricer.swap({ ...swap, fixedFrequency });
  const holderPv = t.side === "buy" ? pv : -pv;
  return { swap, pv, holderPv, parRate, exercise: holderPv > 0 };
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

async function exercised(
  ctx: LifecycleContext,
  t: Swaption,
  e: Expiry,
  at: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  summary.exercised.push(t.tradeId);
  return t.product.settlement === "cash"
    ? cashExercise(t, e, at)
    : physicalExercise(ctx, t, e, at, summary);
}

async function swaptionAtExpiry(
  ctx: LifecycleContext,
  t: Swaption,
  asOf: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  const e = await expiryOf(ctx.pricer, t);
  if (e.exercise) return exercised(ctx, t, e, asOf, summary);
  summary.expired.push(t.tradeId);
  return expired(t, e, asOf);
}

const isBermudanSwaption = (t: RatesTrade): t is Swaption =>
  isSwaption(t) && isBermudan(t.product.option);

/** A Bermudan's exercise dates not yet decided, as times. */
function pendingDates(t: Swaption): number[] {
  const done = t.exerciseCheckedThrough ?? 0;
  return bermudanSchedule(t.product.option)
    .map((years) => t.bookedAt + years * YEAR_MS)
    .filter((at) => at > done);
}

/** When the lifecycle next has something to decide for a trade. */
export function nextDecisionAt(t: RatesTrade): number {
  return isBermudanSwaption(t) ? (pendingDates(t)[0] ?? Number.POSITIVE_INFINITY) : endAt(t);
}

const HALF_DAY = 1 / 730;

/** What the holder keeps by not exercising today: the Bermudan with only the later dates. */
async function holdingValue(pricer: Pricer, t: Swaption, years: number): Promise<number> {
  return (await markProduct(pricer, t.product, years + HALF_DAY)).pv;
}

type Decision = "exercise" | "expire" | "hold";

const decide = (e: Expiry, holding: number, last: boolean): Decision => {
  if (e.exercise && e.holderPv >= holding) return "exercise";
  return last ? "expire" : "hold";
};

const moneyText = (currency: string, n: number): string => `${currency} ${n.toFixed(2)}`;

function held(t: Swaption, e: Expiry, holding: number, at: number): RatesTrade {
  const ccy = currencyOf(t.product);
  const detail = `not exercised on ${new Date(at).toISOString().slice(0, 10)}: exercising worth ${moneyText(ccy, Math.max(0, e.holderPv))} to the holder, holding on worth ${moneyText(ccy, holding)}`;
  return withEvent({ ...t, exerciseCheckedThrough: at, ts: at }, at, "exercise-decision", detail);
}

/**
 * One Bermudan exercise date: the holder exercises when the co-terminal swap is worth more than
 * keeping the later dates; otherwise it is held, or expires after the last date.
 */
async function bermudanDate(
  ctx: LifecycleContext,
  t: Swaption,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  const dates = pendingDates(t);
  const at = dates[0];
  const years = (at - t.bookedAt) / YEAR_MS;
  const maturity = Number(t.product.option.expiryYears) + t.product.option.tenorYears;
  const e = await expiryOf(ctx.pricer, t, maturity - years);
  const holding = await holdingValue(ctx.pricer, t, years);
  const outcomes: Record<Decision, () => RatesTrade | Promise<RatesTrade>> = {
    exercise: () => exercised(ctx, t, e, at, summary),
    expire: () => {
      summary.expired.push(t.tradeId);
      return expired(t, e, at);
    },
    hold: () => {
      summary.held.push(t.tradeId);
      return held(t, e, holding, at);
    },
  };
  return outcomes[decide(e, holding, dates.length === 1)]();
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
  if (isBermudanSwaption(t)) return bermudanDate(ctx, t, summary);
  if (isSwaption(t)) return swaptionAtExpiry(ctx, t, asOf, summary);
  if (t.product.type === "irs") {
    summary.matured.push(t.tradeId);
    return matured(ctx, t, asOf);
  }
  summary.expired.push(t.tradeId);
  return endedUnsettled(t, asOf);
}

const isDue = (t: RatesTrade, asOf: number): boolean =>
  t.state === "LIVE" && nextDecisionAt(t) <= asOf;

/** Every decision due by `asOf`: one for most trades, one per passed date for a Bermudan. */
async function decideDue(
  ctx: LifecycleContext,
  t: RatesTrade,
  asOf: number,
  summary: LifecycleSummary
): Promise<RatesTrade> {
  let next = t;
  while (isDue(next, asOf)) next = await endOfTerm(ctx, next, asOf, summary);
  return next;
}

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
  const ended = await decideDue(ctx, t, asOf, summary);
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
    held: [],
  };
  const trades = (await ctx.store.values()).sort((a, b) => a.bookedAt - b.bookedAt);
  for (const t of trades) {
    await sweepTrade(ctx, t, asOf, summary);
  }
  return summary;
}
