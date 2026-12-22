import { type AlgoPlugin, farSide, numberParam, type Side } from "../plugin.ts";
import { participationQty } from "../schedule.ts";
import { minutesMs, volumeRate, zScore } from "../signals.ts";

/**
 * MEAN_REVERSION: buy dips, sell rallies.
 *
 * Works the order only while the price is stretched from its moving average by at least the
 * entry z-score in the order's favour (below it for a buy, above it for a sell), taking a share
 * of market volume each interval. Without enough history it waits.
 */
const INTERVAL_MS = 5_000;

/** True when `z` is at least `entryZ` standard deviations in the favourable direction. */
export const stretchedInFavour = (z: number, entryZ: number, side: Side): boolean =>
  side === "BUY" ? z <= -entryZ : z >= entryZ;

export const meanReversionPlugin: AlgoPlugin<Record<string, never>> = {
  strategy: "MEAN_REVERSION",
  minIntervalMs: INTERVAL_MS,
  initialState: () => ({}),
  decide: ({ order, params, quote, signals, remaining, now, state }) => {
    const lookback = minutesMs(numberParam(params, "lookbackMinutes") ?? 20);
    const z = zScore(signals.history, now, lookback, quote.mid);
    if (z === null || !stretchedInFavour(z, numberParam(params, "entryZ") ?? 1.5, order.side))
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
      ? { action: "send", quantity, limitPrice: farSide(quote, order.side), state }
      : { action: "wait", state };
  },
};
