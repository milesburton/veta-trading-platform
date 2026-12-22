import type { PluginParamValues } from "#veta/algo-catalogue";
import { type LegFill, type LegInput, type LegOrder, type LegPlugin, legOf } from "../legs.ts";
import {
  aggressiveBy,
  farSide,
  numberParam,
  passiveBy,
  type Quote,
  type Side,
  withinLimit,
  type WorkingOrder,
} from "../plugin.ts";
import { stopTriggered } from "./stop.ts";

/**
 * BRACKET: an entry protected by a take-profit and a stop-loss (ADR 0021).
 *
 * The entry works the parent's quantity on its side, no worse than its limit price when it has
 * one. Every share filled is protected at once: the take-profit is a limit the chosen distance
 * beyond the average entry price, the stop-loss sends at the market once the mid trades the
 * chosen distance through it. A fill on either exit reduces what the other protects, so the two
 * never exit more than was entered; once an exit has traded no more entry is sent. The order
 * finishes when the entry is closed and every filled share has exited.
 */

export const ENTRY = "entry";
export const TAKE_PROFIT = "take-profit";
export const STOP_LOSS = "stop-loss";

const opposite = (side: Side): Side => (side === "BUY" ? "SELL" : "BUY");

/** Take-profit and stop-loss prices for an entry on `side` filled at `avgPrice` on average. */
export function exitPrices(
  avgPrice: number,
  side: Side,
  takeProfitBps: number,
  stopLossBps: number
): { readonly takeProfit: number; readonly stopLoss: number } {
  return {
    takeProfit: aggressiveBy(avgPrice, takeProfitBps, side),
    stopLoss: passiveBy(avgPrice, stopLossBps, side),
  };
}

interface Bracket {
  readonly entry: LegFill;
  readonly takeProfit: LegFill;
  readonly stopLoss: LegFill;
}

const exited = (b: Bracket): number => b.takeProfit.qty + b.stopLoss.qty;
const entryOpen = (b: Bracket, quantity: number): boolean =>
  exited(b) === 0 && b.entry.qty < quantity;

function entryOrder(order: WorkingOrder, b: Bracket): LegOrder[] {
  if (!entryOpen(b, order.quantity) || b.entry.inFlight) return [];
  return [
    {
      leg: ENTRY,
      asset: order.asset,
      side: order.side,
      quantity: order.quantity - b.entry.qty,
      limitPrice: order.limitPrice,
    },
  ];
}

function triggeredExit(
  order: WorkingOrder,
  quote: Quote,
  prices: ReturnType<typeof exitPrices>,
  open: number
): LegOrder[] {
  const side = opposite(order.side);
  const exit = { asset: order.asset, side, quantity: open };
  if (withinLimit(farSide(quote, side), prices.takeProfit, side)) {
    return [{ ...exit, leg: TAKE_PROFIT, limitPrice: prices.takeProfit }];
  }
  return stopTriggered(quote, side, prices.stopLoss) ? [{ ...exit, leg: STOP_LOSS }] : [];
}

const exitBusy = (b: Bracket): boolean => b.takeProfit.inFlight || b.stopLoss.inFlight;

const pricesFor = (avgPrice: number, side: Side, params: PluginParamValues) =>
  exitPrices(
    avgPrice,
    side,
    numberParam(params, "takeProfitBps") ?? 100,
    numberParam(params, "stopLossBps") ?? 50
  );

/** Exits for the filled shares not yet exited. They are priced off the average entry fill. */
function exitOrders(
  order: WorkingOrder,
  b: Bracket,
  quote: Quote,
  params: PluginParamValues
): LegOrder[] {
  const open = b.entry.qty - exited(b);
  if (open <= 0 || exitBusy(b) || b.entry.avgPrice <= 0) return [];
  return triggeredExit(order, quote, pricesFor(b.entry.avgPrice, order.side, params), open);
}

const settled = (b: Bracket): boolean => !b.entry.inFlight && !exitBusy(b);

/** The entry is closed, every filled share has exited and nothing is in flight. */
const finished = (b: Bracket, quantity: number): boolean =>
  !entryOpen(b, quantity) && b.entry.qty <= exited(b) && settled(b);

const bracketOf = (legs: LegInput<unknown>["legs"]): Bracket => ({
  entry: legOf(legs, ENTRY),
  takeProfit: legOf(legs, TAKE_PROFIT),
  stopLoss: legOf(legs, STOP_LOSS),
});

export const bracketPlugin: LegPlugin<Record<string, never>> = {
  kind: "legs",
  strategy: "BRACKET",
  minIntervalMs: 500,
  assets: (order) => [order.asset],
  initialState: () => ({}),
  decide: ({ order, params, quotes, legs, state }) => {
    const quote = quotes[order.asset];
    if (!quote) return { state };
    const b = bracketOf(legs);
    if (finished(b, order.quantity)) {
      return { end: { reason: "complete", note: `exited ${exited(b)}` }, state };
    }
    return { send: [...entryOrder(order, b), ...exitOrders(order, b, quote, params)], state };
  },
};
