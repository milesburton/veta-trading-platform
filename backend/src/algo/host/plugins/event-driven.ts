import { type AlgoPlugin, farSide, numberParam } from "../plugin.ts";
import { dueQty, elapsedFraction } from "../schedule.ts";
import { decayedSentiment, eventWithin, minutesMs } from "../signals.ts";
import { favourableSentiment } from "./sentiment.ts";

/**
 * EVENT_DRIVEN: react to scheduled events and news.
 *
 * Works the order evenly over its life, but stands aside within the blackout window either
 * side of a scheduled event for the symbol (earnings, dividends). When news sentiment crosses
 * the threshold it either accelerates (finishing the order while news is in its favour, holding
 * while it is against) or holds until the news fades, as chosen.
 */
const SENTIMENT_HALF_LIFE_MINUTES = 15;

export type SignalAction = "ACCELERATE" | "HOLD";

export type EventDecision = "blackout" | "accelerate" | "hold" | "schedule";

/** What the order does now, from the event window and the favourable sentiment. */
export function eventDecision(
  inBlackout: boolean,
  favourable: number,
  threshold: number,
  action: SignalAction
): EventDecision {
  if (inBlackout) return "blackout";
  if (Math.abs(favourable) < threshold) return "schedule";
  return action === "ACCELERATE" && favourable > 0 ? "accelerate" : "hold";
}

export const eventDrivenPlugin: AlgoPlugin<Record<string, never>> = {
  strategy: "EVENT_DRIVEN",
  minIntervalMs: 5_000,
  initialState: () => ({}),
  decide: ({ order, params, quote, signals, filledQty, remaining, now, state }) => {
    const blackout = minutesMs(numberParam(params, "blackoutMinutes") ?? 15);
    const sentiment = decayedSentiment(signals.news, now, minutesMs(SENTIMENT_HALF_LIFE_MINUTES));
    const decision = eventDecision(
      blackout > 0 && eventWithin(signals.events, now, blackout) !== undefined,
      favourableSentiment(sentiment, order.side),
      numberParam(params, "sentimentThreshold") ?? 0.5,
      params.onSignal === "HOLD" ? "HOLD" : "ACCELERATE"
    );
    const due =
      decision === "accelerate"
        ? remaining
        : decision === "schedule"
          ? Math.min(remaining, dueQty(order.quantity, elapsedFraction(order, now), filledQty))
          : 0;
    return due > 0
      ? {
          action: "send",
          quantity: due,
          limitPrice: farSide(quote, order.side),
          state,
          note: decision,
        }
      : { action: "wait", state, note: decision };
  },
};
