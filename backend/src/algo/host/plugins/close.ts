import { type AlgoPlugin, farSide, numberParam, SESSION_CLOSE_MINUTE } from "../plugin.ts";
import { dueQty } from "../schedule.ts";

/**
 * CLOSE: work the order into the close.
 *
 * Holds back until a window before the close, then raises its target linearly so the order is
 * done when continuous trading ends, and sends anything left into the closing auction. Each
 * child crosses the spread, because the benchmark is the closing price, not a passive fill.
 */
export function closeTargetFraction(minute: number, windowMinutes: number): number {
  const toClose = SESSION_CLOSE_MINUTE - minute;
  if (toClose >= windowMinutes) return 0;
  if (toClose <= 0) return 1;
  return 1 - toClose / windowMinutes;
}

export const closePlugin: AlgoPlugin<Record<string, never>> = {
  strategy: "CLOSE",
  minIntervalMs: 2_000,
  initialState: () => ({}),
  decide: ({ order, params, quote, market, filledQty, remaining, state }) => {
    const target =
      market.phase === "CLOSING_AUCTION"
        ? 1
        : market.phase === "CONTINUOUS"
          ? closeTargetFraction(market.minute, numberParam(params, "windowMinutes") ?? 30)
          : 0;
    const due = Math.min(remaining, dueQty(order.quantity, target, filledQty));
    return due > 0
      ? { action: "send", quantity: due, limitPrice: farSide(quote, order.side), state }
      : { action: "wait", state };
  },
};
