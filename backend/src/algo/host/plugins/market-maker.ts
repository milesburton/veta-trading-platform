import { numberParam } from "../plugin.ts";
import type { QuotingPlugin } from "../quoting.ts";

/**
 * MARKET_MAKER: two-sided quotes with inventory control (ADR 0020).
 *
 * Quotes a bid and an ask the chosen spread apart around the mid during continuous trading.
 * Both quotes move against the inventory it holds: when long, both move down so the ask is more
 * likely to fill and the bid less; when short, both move up. The host keeps inventory within
 * the parent's quantity either way, so at the limit only the side that reduces it is quoted.
 * Quoting stops for good if the loss (cash plus inventory at the mid) reaches the loss limit.
 */

/** Bid and ask around `mid`, `spreadBps` apart and moved against `inventoryRatio` (-1..+1). */
export function quotePrices(
  mid: number,
  spreadBps: number,
  skewFactor: number,
  inventoryRatio: number
): { readonly bid: number; readonly ask: number } {
  const half = spreadBps / 2;
  const shift = skewFactor * Math.max(-1, Math.min(1, inventoryRatio)) * half;
  return {
    bid: mid * (1 - (half + shift) / 10_000),
    ask: mid * (1 + (half - shift) / 10_000),
  };
}

export const marketMakerPlugin: QuotingPlugin<Record<string, never>> = {
  kind: "quoting",
  strategy: "MARKET_MAKER",
  minIntervalMs: 1_000,
  quoteLifeMs: (params) => (numberParam(params, "quoteSecs") ?? 5) * 1_000,
  initialState: () => ({}),
  quote: ({ order, params, quote, market, inventory, pnl, state }) => {
    const lossLimit = numberParam(params, "lossLimit") ?? 1_000;
    if (lossLimit > 0 && pnl <= -lossLimit) {
      return { stop: `loss limit reached (${pnl.toFixed(2)})`, state };
    }
    if (market.phase !== undefined && market.phase !== "CONTINUOUS") return { state };
    const { bid, ask } = quotePrices(
      quote.mid,
      numberParam(params, "spreadBps") ?? 10,
      numberParam(params, "skewFactor") ?? 0.5,
      inventory / order.quantity
    );
    const quantity = numberParam(params, "quoteSize") ?? 100;
    return { bid: { price: bid, quantity }, ask: { price: ask, quantity }, state };
  },
};
