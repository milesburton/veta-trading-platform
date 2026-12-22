import { type AlgoPlugin, farSide, numberParam, type Side } from "../plugin.ts";
import { participationQty } from "../schedule.ts";
import { minutesMs, sessionVwap, volumeRate } from "../signals.ts";

/**
 * VWAP_REVERSION: work only on the favourable side of VWAP.
 *
 * Takes a share of market volume while the price is below the session VWAP by the margin (for a
 * buy) or above it (for a sell), and pauses otherwise. In the catch-up window before expiry it
 * finishes the order evenly whatever the price.
 */
const INTERVAL_MS = 5_000;

/** True when `price` beats `vwap` by at least `marginBps` for `side`. */
export const favourableToVwap = (
  price: number,
  vwap: number,
  marginBps: number,
  side: Side
): boolean =>
  side === "BUY"
    ? price <= vwap * (1 - marginBps / 10_000)
    : price >= vwap * (1 + marginBps / 10_000);

/** Share of `remaining` due now so the order finishes evenly over `timeLeftMs`. */
export const catchUpQty = (remaining: number, timeLeftMs: number, intervalMs: number): number =>
  timeLeftMs <= intervalMs ? remaining : Math.ceil((remaining * intervalMs) / timeLeftMs);

export const vwapReversionPlugin: AlgoPlugin<Record<string, never>> = {
  strategy: "VWAP_REVERSION",
  minIntervalMs: INTERVAL_MS,
  initialState: () => ({}),
  decide: ({ order, params, quote, signals, remaining, now, state }) => {
    const limitPrice = farSide(quote, order.side);
    const timeLeft = order.expiresAt - now;
    if (timeLeft <= minutesMs(numberParam(params, "catchUpMinutes") ?? 5)) {
      return {
        action: "send",
        quantity: catchUpQty(remaining, timeLeft, INTERVAL_MS),
        limitPrice,
        state,
        note: "catch-up",
      };
    }
    const vwap = sessionVwap(signals.history, now);
    if (
      vwap === null ||
      !favourableToVwap(quote.mid, vwap, numberParam(params, "marginBps") ?? 5, order.side)
    )
      return { action: "wait", state };
    const quantity = Math.min(
      remaining,
      participationQty(
        volumeRate(signals.history),
        numberParam(params, "maxParticipationPct") ?? 10,
        INTERVAL_MS
      )
    );
    return quantity > 0
      ? { action: "send", quantity, limitPrice, state }
      : { action: "wait", state };
  },
};
