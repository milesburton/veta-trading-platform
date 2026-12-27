import type { PluginParamValues } from "#veta/algo-catalogue";
import {
  type AlgoPlugin,
  aggressiveBy,
  type DarkProbe,
  type MarketContext,
  numberParam,
  type Side,
  takeableLevels,
  withinLimit,
} from "../plugin.ts";

/**
 * LIQUIDITY_SEEKING: probe the dark pool, then take displayed liquidity when it appears.
 *
 * First it rests the whole remainder in the dark pool for a few seconds, crossing at the mid in
 * pieces of at least the minimum dark fill. Then it watches the displayed book across venues and,
 * when enough size shows within a tolerance of the mid, takes a share of it at once. It probes
 * the dark pool again after the retry interval. Slivers below the minimum take are ignored so
 * the order does not chip away at thin quotes.
 */

export interface LiquiditySeekingState {
  readonly lastProbeAt?: number;
}

const param = (params: PluginParamValues, key: string, fallback: number): number =>
  numberParam(params, key) ?? fallback;

export function availableWithin(market: MarketContext, side: Side, limit: number): number {
  return takeableLevels(market, side)
    .filter((level) => withinLimit(level.price, limit, side))
    .reduce((total, level) => total + level.size, 0);
}

const probeDue = (state: LiquiditySeekingState, retryMs: number, now: number): boolean =>
  state.lastProbeAt === undefined || now - state.lastProbeAt >= retryMs;

/** A dark probe for the remainder, if one is due and the remainder is worth resting. */
export function darkProbe(
  params: PluginParamValues,
  remaining: number,
  state: LiquiditySeekingState,
  now: number
): DarkProbe | null {
  const restMs = param(params, "darkProbeSeconds", 5) * 1_000;
  const minQty = param(params, "darkMinQty", 500);
  const worthIt = [restMs > 0, remaining >= minQty].every(Boolean);
  return worthIt && probeDue(state, param(params, "darkRetrySeconds", 30) * 1_000, now)
    ? { restMs, minQty }
    : null;
}

export const liquiditySeekingPlugin: AlgoPlugin<LiquiditySeekingState> = {
  strategy: "LIQUIDITY_SEEKING",
  minIntervalMs: 500,
  initialState: () => ({}),
  decide: ({ order, params, quote, market, remaining, state, now }) => {
    const limit = aggressiveBy(quote.mid, param(params, "toleranceBps", 5), order.side);
    const dark = darkProbe(params, remaining, state, now);
    if (dark) {
      return {
        action: "send",
        quantity: remaining,
        limitPrice: limit,
        dark,
        state: { lastProbeAt: now },
      };
    }
    const available = availableWithin(market, order.side, limit);
    const take = Math.min(
      remaining,
      Math.floor((available * param(params, "maxTakePct", 50)) / 100)
    );
    const minimum = Math.min(remaining, param(params, "minFillQty", 100));
    return take >= minimum && take > 0
      ? { action: "send", quantity: take, limitPrice: limit, state }
      : { action: "wait", state };
  },
};
