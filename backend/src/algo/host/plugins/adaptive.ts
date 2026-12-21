import { type AlgoPlugin, farSide, numberParam, passiveBy } from "../plugin.ts";

/**
 * ADAPTIVE: an adaptive limit that walks towards the market.
 *
 * Starts priced passively inside the mid and walks its limit towards the far side as the
 * order's time passes, faster at higher urgency and when fills fall behind schedule. Urgency
 * 50 is neutral pace, as for ARRIVAL_PRICE. The host never lets a child price beyond the
 * order's own limit.
 */
export const SLICES = 10;

/** 0 = start passive, 1 = at the far side. */
export function walkFraction(
  elapsedFraction: number,
  urgency: number,
  filledFraction: number
): number {
  const aim = Math.min(1, Math.max(0, elapsedFraction) * Math.max(0.1, urgency / 50));
  const behind = Math.max(0, aim - filledFraction);
  return Math.min(1, aim + behind);
}

export const adaptivePlugin: AlgoPlugin<{ readonly lastSentAt: number | null }> = {
  strategy: "ADAPTIVE",
  minIntervalMs: 1_000,
  initialState: () => ({ lastSentAt: null }),
  decide: ({ order, params, quote, filledQty, remaining, now, state }) => {
    const span = Math.max(1, order.expiresAt - order.receivedAt);
    const sliceGapMs = span / SLICES;
    if (state.lastSentAt !== null && now - state.lastSentAt < sliceGapMs / 2) {
      return { action: "wait", state };
    }
    const walk = walkFraction(
      (now - order.receivedAt) / span,
      numberParam(params, "urgency") ?? 50,
      filledQty / order.quantity
    );
    const start = passiveBy(quote.mid, numberParam(params, "startOffsetBps") ?? 5, order.side);
    const far = farSide(quote, order.side);
    return {
      action: "send",
      quantity: Math.min(remaining, Math.ceil(order.quantity / SLICES)),
      limitPrice: start + (far - start) * walk,
      state: { lastSentAt: now },
    };
  },
};
