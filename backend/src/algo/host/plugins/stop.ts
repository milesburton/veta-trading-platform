import { type AlgoPlugin, aggressiveBy, numberParam, type Quote, type Side } from "../plugin.ts";

/**
 * STOP: stop and stop-limit orders.
 *
 * Holds the order until the market trades through the stop price (at or above it for a buy,
 * at or below it for a sell). Once triggered it works the rest of the order at the market, or
 * no worse than the stop plus a limit offset when one is set.
 */
export const stopTriggered = (quote: Quote, side: Side, stopPrice: number): boolean =>
  side === "BUY" ? quote.mid >= stopPrice : quote.mid <= stopPrice;

export const stopPlugin: AlgoPlugin<{ readonly triggeredAt: number | null }> = {
  strategy: "STOP",
  minIntervalMs: 500,
  initialState: () => ({ triggeredAt: null }),
  decide: ({ order, params, quote, remaining, now, state }) => {
    const stopPrice = numberParam(params, "stopPrice");
    if (stopPrice === undefined) return { action: "wait", state, note: "no stop price" };
    const triggered = state.triggeredAt !== null || stopTriggered(quote, order.side, stopPrice);
    if (!triggered) return { action: "wait", state };
    const offsetBps = numberParam(params, "limitOffsetBps") ?? 0;
    return {
      action: "send",
      quantity: remaining,
      limitPrice: offsetBps > 0 ? aggressiveBy(stopPrice, offsetBps, order.side) : undefined,
      state: { triggeredAt: state.triggeredAt ?? now },
    };
  },
};
