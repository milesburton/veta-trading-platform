import { type AlgoPlugin, farSide, numberParam } from "../plugin.ts";
import { dueQty } from "../schedule.ts";

/**
 * OPEN: participate in the open.
 *
 * Sends a share of the order as soon as continuous trading is open, then works the remainder on
 * a schedule that front-loads into the first minutes and tails off. Arriving after the open, it
 * treats its arrival as the start, so a late order still front-loads rather than dumping the lot.
 */
const DECAY = 3;

export function openTargetFraction(
  elapsedMinutes: number,
  openingPct: number,
  completionMinutes: number
): number {
  const opening = Math.min(1, Math.max(0, openingPct / 100));
  const t = Math.min(1, Math.max(0, elapsedMinutes / completionMinutes));
  const curve = (1 - Math.exp(-DECAY * t)) / (1 - Math.exp(-DECAY));
  return opening + (1 - opening) * curve;
}

export const openPlugin: AlgoPlugin<{ readonly startMinute: number | null }> = {
  strategy: "OPEN",
  minIntervalMs: 2_000,
  initialState: () => ({ startMinute: null }),
  decide: ({ order, params, quote, market, filledQty, remaining, state }) => {
    if (market.phase !== undefined && market.phase !== "CONTINUOUS") {
      return { action: "wait", state };
    }
    const startMinute = state.startMinute ?? market.minute;
    // The simulated day wraps at minute 390; past the wrap the schedule is simply complete.
    const elapsed = market.minute >= startMinute ? market.minute - startMinute : Infinity;
    const target = openTargetFraction(
      elapsed,
      numberParam(params, "openingPct") ?? 30,
      numberParam(params, "completionMinutes") ?? 30
    );
    const next = { startMinute };
    const due = Math.min(remaining, dueQty(order.quantity, target, filledQty));
    return due > 0
      ? { action: "send", quantity: due, limitPrice: farSide(quote, order.side), state: next }
      : { action: "wait", state: next };
  },
};
