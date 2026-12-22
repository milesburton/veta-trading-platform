import type { PluginParamValues } from "#veta/algo-catalogue";
import type { PluginStrategy } from "#veta/primitives";
import type { OrderProgress } from "../fill-progress.ts";
import type { MarketContext, Quote, Side, WorkingOrder } from "./plugin.ts";

/**
 * Quoting plugins (ADR 0020): strategies that keep a bid and an ask working at once, such as
 * MARKET_MAKER. The plugin says where it wants each side; the host keeps at most one resting
 * child per side, each with a short expiry so it is replaced at the next price, and caps every
 * quote so that inventory (bought less sold) never goes beyond the parent's quantity either way.
 */

export interface QuoteSide {
  readonly price: number;
  readonly quantity: number;
}

export interface QuoteInput<S> {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly quote: Quote;
  readonly market: MarketContext;
  /** Shares bought less shares sold so far. */
  readonly inventory: number;
  /** Cash from sales less cost of purchases, plus inventory marked at the mid. */
  readonly pnl: number;
  readonly now: number;
  readonly state: S;
}

export interface QuoteDecision<S> {
  readonly bid?: QuoteSide;
  readonly ask?: QuoteSide;
  /** Set to stop quoting for good, with the reason. */
  readonly stop?: string;
  readonly state: S;
}

export interface QuotingPlugin<S> {
  readonly kind: "quoting";
  readonly strategy: PluginStrategy;
  readonly minIntervalMs: number;
  /** How long each quote rests before it expires and is replaced. */
  quoteLifeMs(params: PluginParamValues): number;
  initialState(order: WorkingOrder, params: PluginParamValues): S;
  quote(input: QuoteInput<S>): QuoteDecision<S>;
}

export interface WorkingQuote {
  readonly childId: string;
  readonly side: Side;
  readonly quantity: number;
  readonly limitPrice: number;
  readonly expiresAt: number;
}

export interface QuoteRuntime {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly state: unknown;
  readonly bid: WorkingQuote | null;
  readonly ask: WorkingQuote | null;
  readonly childCount: number;
  readonly lastDecisionAt: number;
  /** Why quoting stopped, once it has. */
  readonly stopped: string | null;
}

export type QuoteStepResult =
  | { readonly kind: "expired" }
  | { readonly kind: "stopped"; readonly reason: string }
  | {
      readonly kind: "working";
      readonly runtime: QuoteRuntime;
      readonly children: readonly WorkingQuote[];
    };

/** A quote that has outlived its expiry by this long without a done record counts as done. */
export const QUOTE_SETTLE_GRACE_MS = 3_000;

export const inventoryOf = (progress: OrderProgress): number =>
  progress.sides.buy.qty - progress.sides.sell.qty;

export const pnlOf = (progress: OrderProgress, mid: number): number =>
  progress.sides.sell.notional - progress.sides.buy.notional + inventoryOf(progress) * mid;

/** Largest quote on `side` that keeps inventory within `limit` shares either way. */
export const roomFor = (side: Side, inventory: number, limit: number): number =>
  Math.max(0, side === "BUY" ? limit - inventory : limit + inventory);

const settle = (
  working: WorkingQuote | null,
  progress: OrderProgress,
  now: number
): WorkingQuote | null =>
  !working ||
  progress.doneChildIds.includes(working.childId) ||
  now >= working.expiresAt + QUOTE_SETTLE_GRACE_MS
    ? null
    : working;

export function startQuoteRuntime(
  order: WorkingOrder,
  params: PluginParamValues,
  plugin: QuotingPlugin<unknown>
): QuoteRuntime {
  return {
    order,
    params,
    state: plugin.initialState(order, params),
    bid: null,
    ask: null,
    childCount: 0,
    lastDecisionAt: 0,
    stopped: null,
  };
}

const round = (price: number): number => Number(price.toFixed(4));

/** One evaluation of one quoting order. Pure, like `step`. */
export function quoteStep(
  runtime: QuoteRuntime,
  plugin: QuotingPlugin<unknown>,
  progress: OrderProgress | null,
  quote: Quote | null,
  now: number,
  market: MarketContext
): QuoteStepResult {
  const { order } = runtime;
  if (now >= order.expiresAt) return { kind: "expired" };
  if (!progress || !quote) return { kind: "working", runtime, children: [] };

  const bid = settle(runtime.bid, progress, now);
  const ask = settle(runtime.ask, progress, now);
  const settled = { ...runtime, bid, ask };
  if (settled.stopped !== null) {
    return bid || ask
      ? { kind: "working", runtime: settled, children: [] }
      : { kind: "stopped", reason: settled.stopped };
  }
  // The plugin runs every interval even while both quotes rest, so a stop is never missed.
  if (now - runtime.lastDecisionAt < plugin.minIntervalMs) {
    return { kind: "working", runtime: settled, children: [] };
  }

  const inventory = inventoryOf(progress);
  const decision = plugin.quote({
    order,
    params: runtime.params,
    quote,
    market,
    inventory,
    pnl: pnlOf(progress, quote.mid),
    now,
    state: runtime.state,
  });
  const decided = {
    ...settled,
    state: decision.state,
    lastDecisionAt: now,
    stopped: decision.stop ?? null,
  };
  if (decision.stop !== undefined) return { kind: "working", runtime: decided, children: [] };

  const expiresAt = Math.min(order.expiresAt, now + plugin.quoteLifeMs(runtime.params));
  const plan = (side: Side, wanted: QuoteSide | undefined, index: number): WorkingQuote | null => {
    if (!wanted || !(wanted.price > 0)) return null;
    const quantity = Math.floor(
      Math.min(wanted.quantity, roomFor(side, inventory, order.quantity))
    );
    if (quantity <= 0) return null;
    return {
      childId: `${order.orderId}-${order.strategy.toLowerCase()}-${index}`,
      side,
      quantity,
      limitPrice: round(wanted.price),
      expiresAt,
    };
  };
  const crossed =
    decision.bid !== undefined &&
    decision.ask !== undefined &&
    decision.bid.price >= decision.ask.price;
  const newBid = bid || crossed ? null : plan("BUY", decision.bid, decided.childCount + 1);
  const newAsk =
    ask || crossed ? null : plan("SELL", decision.ask, decided.childCount + (newBid ? 2 : 1));
  const children = [newBid, newAsk].filter((c): c is WorkingQuote => c !== null);
  return {
    kind: "working",
    runtime: {
      ...decided,
      bid: bid ?? newBid,
      ask: ask ?? newAsk,
      childCount: decided.childCount + children.length,
    },
    children,
  };
}
