import { type AlgoPlugin, farSide, numberParam, type Side, withinLimit } from "../plugin.ts";

/**
 * LADDER: scale in across evenly spaced prices.
 *
 * Splits the order into equal rungs. The first rung is priced at the far side on arrival and
 * each later rung a fixed spacing further in the passive direction; a rung fills when the market
 * reaches its price. If the market runs away from the next unfilled rung by more than one
 * spacing, the ladder moves so that rung sits at the market again.
 */
const sign = (side: Side): number => (side === "BUY" ? -1 : 1);

export const rungPrice = (anchor: number, rung: number, spacingBps: number, side: Side): number =>
  anchor * (1 + (sign(side) * spacingBps * rung) / 10_000);

/** The anchor that puts `rung` at `price`. */
const anchorFor = (price: number, rung: number, spacingBps: number, side: Side): number =>
  price / (1 + (sign(side) * spacingBps * rung) / 10_000);

/** Number of rungs, counted from the first, whose price the far side has reached. */
export function rungsReached(
  far: number,
  anchor: number,
  levels: number,
  spacingBps: number,
  side: Side
): number {
  const reached = Array.from({ length: levels }, (_, rung) =>
    withinLimit(far, rungPrice(anchor, rung, spacingBps, side), side)
  );
  const firstMissed = reached.indexOf(false);
  return firstMissed === -1 ? levels : firstMissed;
}

export const ladderPlugin: AlgoPlugin<{ readonly anchor: number | null }> = {
  strategy: "LADDER",
  minIntervalMs: 1_000,
  initialState: () => ({ anchor: null }),
  decide: ({ order, params, quote, filledQty, remaining, state }) => {
    const levels = Math.round(numberParam(params, "levels") ?? 5);
    const spacing = numberParam(params, "spacingBps") ?? 20;
    const rungQty = order.quantity / levels;
    const rungsFilled = Math.min(levels, Math.floor(filledQty / rungQty + 1e-9));
    const far = farSide(quote, order.side);

    const current = state.anchor ?? far;
    const next = rungPrice(current, rungsFilled, spacing, order.side);
    const ranAway = !withinLimit(far, rungPrice(next, -1, spacing, order.side), order.side);
    const anchor = ranAway ? anchorFor(far, rungsFilled, spacing, order.side) : current;

    const reached = rungsReached(far, anchor, levels, spacing, order.side);
    const due = Math.min(remaining, Math.ceil(reached * rungQty - 1e-9) - filledQty);
    if (reached === 0 || due <= 0) return { action: "wait", state: { anchor } };
    return {
      action: "send",
      quantity: due,
      limitPrice: rungPrice(anchor, reached - 1, spacing, order.side),
      state: { anchor },
    };
  },
};
