import type { PluginParamValues } from "#veta/algo-catalogue";
import type { MarketTick, SessionPhase } from "#veta/market-client";
import type { PluginStrategy } from "#veta/primitives";
import type { SignalContext } from "./signals.ts";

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

export interface Level {
  readonly price: number;
  readonly size: number;
}

/** What the plugin can see of the market beyond the best quote. */
export interface MarketContext {
  readonly phase?: SessionPhase;
  /** Simulated market minute, 0-389; one market minute is one real minute. */
  readonly minute: number;
  /** Displayed asks across venues, best (lowest) first. */
  readonly asks: readonly Level[];
  /** Displayed bids across venues, best (highest) first. */
  readonly bids: readonly Level[];
}

export const EMPTY_MARKET: MarketContext = { minute: 0, asks: [], bids: [] };

/** Continuous trading in the simulated day ends at minute 380; the closing auction follows. */
export const SESSION_CLOSE_MINUTE = 380;

export interface DecideInput<S> {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly quote: Quote;
  readonly market: MarketContext;
  /** Price history, news sentiment and scheduled events for the order's asset. */
  readonly signals: SignalContext;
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
      /** Rest the child in the dark pool instead of taking lit liquidity. Needs a limit price. */
      readonly dark?: DarkProbe;
      readonly state: S;
      readonly note?: string;
    };

/** A child that rests in DARK1 for `restMs` and only executes in pieces of at least `minQty`. */
export interface DarkProbe {
  readonly restMs: number;
  readonly minQty: number;
}

export interface AlgoPlugin<S> {
  readonly strategy: PluginStrategy;
  /** Fastest pace the host may call `decide` for one order. */
  readonly minIntervalMs: number;
  initialState(order: WorkingOrder, params: PluginParamValues, quote: Quote, now: number): S;
  decide(input: DecideInput<S>): Decision<S>;
}

const DEFAULT_HALF_SPREAD_BPS = 2.5;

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

/** Session phase, minute and displayed depth for `asset`, aggregated across venues. */
export function marketContextFor(
  tick: Pick<MarketTick, "venueBooks" | "marketMinute" | "sessionPhase">,
  asset: string
): MarketContext {
  const books = Object.values(tick.venueBooks ?? {}).flatMap((byAsset) => {
    const book = byAsset[asset];
    return book ? [book] : [];
  });
  return {
    phase: tick.sessionPhase,
    minute: tick.marketMinute,
    asks: books.flatMap((b) => b.asks).toSorted((a, b) => a.price - b.price),
    bids: books.flatMap((b) => b.bids).toSorted((a, b) => b.price - a.price),
  };
}

/** Levels a trader on `side` can take: asks for a buy, bids for a sell, best first. */
export const takeableLevels = (market: MarketContext, side: Side): readonly Level[] =>
  side === "BUY" ? market.asks : market.bids;

/** True when `price` is at or better than `limit` for a trader on `side`. */
export const withinLimit = (price: number, limit: number, side: Side): boolean =>
  side === "BUY" ? price <= limit : price >= limit;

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
