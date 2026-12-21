import { type AlgoPlugin, farSide, nearSide, numberParam, passiveBy } from "../plugin.ts";

/**
 * PEG: pegged limit order.
 *
 * Keeps one child pegged to a reference price: the same-side best (PRIMARY), the mid (MID) or
 * the far side (MARKET), moved by an offset in the passive direction. A new child is priced
 * from the latest quote at most once per reprice interval, so the peg follows the market.
 */
export const pegPlugin: AlgoPlugin<{ readonly lastSentAt: number | null }> = {
  strategy: "PEG",
  minIntervalMs: 1_000,
  initialState: () => ({ lastSentAt: null }),
  decide: ({ order, params, quote, remaining, now, state }) => {
    const repriceMs = (numberParam(params, "repriceSecs") ?? 5) * 1_000;
    if (state.lastSentAt !== null && now - state.lastSentAt < repriceMs) {
      return { action: "wait", state };
    }
    const reference =
      params.pegType === "PRIMARY"
        ? nearSide(quote, order.side)
        : params.pegType === "MARKET"
          ? farSide(quote, order.side)
          : quote.mid;
    return {
      action: "send",
      quantity: remaining,
      limitPrice: passiveBy(reference, numberParam(params, "offsetBps") ?? 0, order.side),
      state: { lastSentAt: now },
    };
  },
};
