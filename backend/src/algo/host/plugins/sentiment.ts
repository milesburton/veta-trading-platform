import { type AlgoPlugin, farSide, numberParam, type Side } from "../plugin.ts";
import { dueQty } from "../schedule.ts";
import { decayedSentiment, minutesMs } from "../signals.ts";

/**
 * SENTIMENT: pace execution on news sentiment.
 *
 * Runs at a pace (a percentage of the order per minute) between a minimum and a maximum: the
 * maximum when news about the symbol is strongly in the order's favour (good news for a buy,
 * bad news for a sell), the minimum when it is strongly against, the midpoint when there is
 * none. Each story's weight halves every half-life.
 */
export interface SentimentState {
  /** Shares the order should have filled by now at the paces so far. */
  readonly target: number;
  readonly lastAt: number;
}

/** Sentiment from the order's point of view: positive when it favours the order. */
export const favourableSentiment = (sentiment: number, side: Side): number =>
  side === "BUY" ? sentiment : -sentiment;

/** Pace, % of the order per minute, for a favourable sentiment from -1 to +1. */
export const paceFor = (favourable: number, minPct: number, maxPct: number): number => {
  const low = Math.min(minPct, maxPct);
  const high = Math.max(minPct, maxPct);
  return low + ((high - low) * (Math.max(-1, Math.min(1, favourable)) + 1)) / 2;
};

export const sentimentPlugin: AlgoPlugin<SentimentState> = {
  strategy: "SENTIMENT",
  minIntervalMs: 5_000,
  initialState: (order) => ({ target: 0, lastAt: order.receivedAt }),
  decide: ({ order, params, quote, signals, filledQty, remaining, now, state }) => {
    const sentiment = decayedSentiment(
      signals.news,
      now,
      minutesMs(numberParam(params, "halfLifeMinutes") ?? 10)
    );
    const pace = paceFor(
      favourableSentiment(sentiment, order.side),
      numberParam(params, "minPacePct") ?? 2,
      numberParam(params, "maxPacePct") ?? 20
    );
    const target = state.target + (order.quantity * pace * (now - state.lastAt)) / (100 * 60_000);
    const next = { target, lastAt: now };
    const due = Math.min(remaining, dueQty(order.quantity, target / order.quantity, filledQty));
    return due > 0
      ? { action: "send", quantity: due, limitPrice: farSide(quote, order.side), state: next }
      : { action: "wait", state: next };
  },
};
