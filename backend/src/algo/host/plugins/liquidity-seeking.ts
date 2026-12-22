import {
  type AlgoPlugin,
  aggressiveBy,
  type MarketContext,
  numberParam,
  type Side,
  takeableLevels,
  withinLimit,
} from "../plugin.ts";

/**
 * LIQUIDITY_SEEKING: take displayed liquidity when it appears.
 *
 * Watches the displayed book across venues and, when enough size shows within a tolerance of
 * the mid, takes a share of it at once. Slivers below the minimum take are ignored so the order
 * does not chip away at thin quotes. Lit venues only: routing children to the dark pool needs
 * EMS support first.
 */
export function availableWithin(market: MarketContext, side: Side, limit: number): number {
  return takeableLevels(market, side)
    .filter((level) => withinLimit(level.price, limit, side))
    .reduce((total, level) => total + level.size, 0);
}

export const liquiditySeekingPlugin: AlgoPlugin<Record<string, never>> = {
  strategy: "LIQUIDITY_SEEKING",
  minIntervalMs: 500,
  initialState: () => ({}),
  decide: ({ order, params, quote, market, remaining, state }) => {
    const limit = aggressiveBy(quote.mid, numberParam(params, "toleranceBps") ?? 5, order.side);
    const available = availableWithin(market, order.side, limit);
    const take = Math.min(
      remaining,
      Math.floor((available * (numberParam(params, "maxTakePct") ?? 50)) / 100)
    );
    const minimum = Math.min(remaining, numberParam(params, "minFillQty") ?? 100);
    return take >= minimum && take > 0
      ? { action: "send", quantity: take, limitPrice: limit, state }
      : { action: "wait", state };
  },
};
