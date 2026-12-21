import { type AlgoPlugin, numberParam, type Side } from "../plugin.ts";

/**
 * TRAILING_STOP: a stop that follows the market.
 *
 * A sell tracks the highest mid since it became active and triggers when the mid falls the
 * trail distance below it; a buy tracks the lowest mid and triggers on a rise. With an
 * activation price it only starts trailing once the market reaches that price. Once triggered
 * it works the rest of the order at the market.
 */
export interface TrailingState {
  readonly extreme: number | null;
  readonly triggered: boolean;
}

export const isActivated = (mid: number, side: Side, activationPrice: number | undefined) =>
  activationPrice === undefined ||
  (side === "SELL" ? mid >= activationPrice : mid <= activationPrice);

export function trail(
  state: TrailingState,
  mid: number,
  side: Side,
  trailBps: number,
  activationPrice: number | undefined
): TrailingState {
  if (state.triggered) return state;
  if (state.extreme === null && !isActivated(mid, side, activationPrice)) return state;
  const extreme =
    state.extreme === null
      ? mid
      : side === "SELL"
        ? Math.max(state.extreme, mid)
        : Math.min(state.extreme, mid);
  const stopLevel = extreme * (1 + ((side === "SELL" ? -1 : 1) * trailBps) / 10_000);
  const triggered = side === "SELL" ? mid <= stopLevel : mid >= stopLevel;
  return { extreme, triggered };
}

export const trailingStopPlugin: AlgoPlugin<TrailingState> = {
  strategy: "TRAILING_STOP",
  minIntervalMs: 500,
  initialState: () => ({ extreme: null, triggered: false }),
  decide: ({ order, params, quote, remaining, state }) => {
    const next = trail(
      state,
      quote.mid,
      order.side,
      numberParam(params, "trailBps") ?? 100,
      numberParam(params, "activationPrice")
    );
    return next.triggered
      ? { action: "send", quantity: remaining, state: next }
      : { action: "wait", state: next };
  },
};
