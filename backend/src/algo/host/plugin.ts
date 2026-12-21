import type { PluginParamValues } from "#veta/algo-catalogue";
import type { MarketTick } from "#veta/market-client";
import type { PluginStrategy } from "#veta/primitives";

/**
 * Contract between the algo host and a strategy plugin (ADR 0019).
 *
 * A plugin is a pure decision function. The host owns everything with side effects: the bus,
 * fill progress from the journal, one child in flight, depth caps, the parent's limit price,
 * heartbeats and expiry.
 */

export type Side = "BUY" | "SELL";

export interface WorkingOrder {
  readonly orderId: string;
  readonly clientOrderId?: string;
  readonly userId?: string;
  readonly strategy: PluginStrategy;
  readonly asset: string;
  readonly side: Side;
  readonly quantity: number;
  readonly limitPrice?: number;
  readonly receivedAt: number;
  /** Absolute expiry, ms since epoch. */
  readonly expiresAt: number;
}

export interface Quote {
  readonly bid: number;
  readonly ask: number;
  readonly mid: number;
}

export interface DecideInput<S> {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly quote: Quote;
  readonly filledQty: number;
  /** Quantity not yet filled and not in flight. */
  readonly remaining: number;
  readonly now: number;
  readonly state: S;
}

export type Decision<S> =
  | { readonly action: "wait"; readonly state: S; readonly note?: string }
  | {
      readonly action: "send";
      readonly quantity: number;
      /** Omit to send at the market (the host still applies the parent's limit price). */
      readonly limitPrice?: number;
      readonly state: S;
      readonly note?: string;
    };

export interface AlgoPlugin<S> {
  readonly strategy: PluginStrategy;
  /** Fastest pace the host may call `decide` for one order. */
  readonly minIntervalMs: number;
  initialState(order: WorkingOrder, params: PluginParamValues, quote: Quote, now: number): S;
  decide(input: DecideInput<S>): Decision<S>;
}

export const DEFAULT_HALF_SPREAD_BPS = 2.5;

/** Best bid and ask across venues, falling back to the last price with a notional spread. */
export function quoteFor(
  tick: Pick<MarketTick, "prices" | "venueBooks">,
  asset: string
): Quote | null {
  const books = Object.values(tick.venueBooks ?? {}).flatMap((byAsset) => {
    const book = byAsset[asset];
    return book ? [book] : [];
  });
  const bids = books.flatMap((b) => (b.bids[0] ? [b.bids[0].price] : []));
  const asks = books.flatMap((b) => (b.asks[0] ? [b.asks[0].price] : []));
  if (bids.length > 0 && asks.length > 0) {
    const bid = Math.max(...bids);
    const ask = Math.min(...asks);
    if (bid < ask) return { bid, ask, mid: (bid + ask) / 2 };
  }
  const last = tick.prices[asset];
  if (!last || last <= 0) return null;
  const half = (last * DEFAULT_HALF_SPREAD_BPS) / 10_000;
  return { bid: last - half, ask: last + half, mid: last };
}

/** The price a trader on `side` pays to cross: the ask for a buy, the bid for a sell. */
export const farSide = (quote: Quote, side: Side): number =>
  side === "BUY" ? quote.ask : quote.bid;

/** The same-side best: the bid for a buy, the ask for a sell. */
export const nearSide = (quote: Quote, side: Side): number =>
  side === "BUY" ? quote.bid : quote.ask;

/** Moves `price` by `bps` in the passive direction for `side` (down for a buy, up for a sell). */
export const passiveBy = (price: number, bps: number, side: Side): number =>
  price * (1 + ((side === "BUY" ? -1 : 1) * bps) / 10_000);

/** Moves `price` by `bps` in the aggressive direction for `side` (up for a buy, down for a sell). */
export const aggressiveBy = (price: number, bps: number, side: Side): number =>
  passiveBy(price, -bps, side);

/** The tighter of two limits for `side`: the lower for a buy, the higher for a sell. */
export const tighterLimit = (a: number, b: number, side: Side): number =>
  side === "BUY" ? Math.min(a, b) : Math.max(a, b);

export const numberParam = (params: PluginParamValues, key: string): number | undefined => {
  const value = params[key];
  return typeof value === "number" ? value : undefined;
};
