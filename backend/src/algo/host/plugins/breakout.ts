import { type AlgoPlugin, farSide, numberParam, type Side } from "../plugin.ts";
import { minutesMs, priceRange } from "../signals.ts";

/**
 * BREAKOUT: trade on range breakouts.
 *
 * Waits for the price to clear the recent high (for a buy) or low (for a sell) by a threshold,
 * then crosses the spread for as much as the book allows while the price holds beyond the
 * breakout level. If it falls back, the order stops and sits out a cooldown before it looks
 * for a new breakout.
 */
export interface BreakoutState {
  /** Breakout level while a breakout is being traded; null while watching. */
  readonly level: number | null;
  readonly cooldownUntil: number;
}

/** The price that counts as a breakout of `range` by `bps` for `side`. */
export const breakoutLevel = (
  range: { readonly high: number; readonly low: number },
  bps: number,
  side: Side
): number => (side === "BUY" ? range.high * (1 + bps / 10_000) : range.low * (1 - bps / 10_000));

/** True while `price` is at or beyond `level` in the breakout direction for `side`. */
const beyondLevel = (price: number, level: number, side: Side): boolean =>
  side === "BUY" ? price >= level : price <= level;

export const breakoutPlugin: AlgoPlugin<BreakoutState> = {
  strategy: "BREAKOUT",
  minIntervalMs: 1_000,
  initialState: () => ({ level: null, cooldownUntil: 0 }),
  decide: ({ order, params, quote, signals, remaining, now, state }) => {
    const send = (level: number) =>
      ({
        action: "send",
        quantity: remaining,
        limitPrice: farSide(quote, order.side),
        state: { level, cooldownUntil: state.cooldownUntil },
      }) as const;

    if (state.level !== null) {
      if (beyondLevel(quote.mid, state.level, order.side)) return send(state.level);
      const cooldownMs = (numberParam(params, "cooldownSecs") ?? 60) * 1_000;
      return {
        action: "wait",
        state: { level: null, cooldownUntil: now + cooldownMs },
        note: "momentum lost",
      };
    }
    if (now < state.cooldownUntil) return { action: "wait", state };

    const range = priceRange(
      signals.history,
      now,
      minutesMs(numberParam(params, "lookbackMinutes") ?? 15)
    );
    if (!range) return { action: "wait", state };
    const level = breakoutLevel(range, numberParam(params, "breakoutBps") ?? 10, order.side);
    return beyondLevel(quote.mid, level, order.side) ? send(level) : { action: "wait", state };
  },
};
