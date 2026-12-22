import type { PluginParamValues } from "#veta/algo-catalogue";
import { extraLegs, type LegSpec } from "#veta/multi-leg";
import { type LegDecision, type LegFill, type LegOrder, legOf } from "./legs.ts";
import { numberParam, type Quote, type WorkingOrder } from "./plugin.ts";

/**
 * Programs: orders that work several symbols together and keep them in step (PAIRS, BASKET;
 * ADR 0021). The order is the first leg, at its own limit price; the others come from its
 * parameters and are sent at the market. No leg may run more than the tolerance ahead of the
 * slowest leg's completion, so a leg that cannot trade holds the others back.
 */

export interface ProgramLeg extends LegSpec {
  readonly leg: string;
  readonly limitPrice?: number;
}

/** The order's own leg first, then the legs its parameters add. */
export function programLegs(order: WorkingOrder, params: PluginParamValues): ProgramLeg[] {
  const own: ProgramLeg = {
    leg: "leg-1",
    asset: order.asset,
    side: order.side,
    quantity: order.quantity,
    limitPrice: order.limitPrice,
  };
  const others = extraLegs(order.strategy, params, order).map((l, i) => ({
    ...l,
    leg: `leg-${i + 2}`,
  }));
  return [own, ...others];
}

const completion = (leg: ProgramLeg, fill: LegFill): number => Math.min(1, fill.qty / leg.quantity);

function legAllowance(leg: ProgramLeg, fill: LegFill, slowest: number, tolerance: number): number {
  // Rounded up so a small leg still moves; the epsilon absorbs floating-point error (0.05 + 0.1).
  const target = Math.min(leg.quantity, Math.ceil((slowest + tolerance) * leg.quantity - 1e-9));
  return fill.inFlight ? 0 : target - fill.qty;
}

/** What each leg may send now so that none gets more than `tolerance` (0-1) ahead of the slowest. */
export function balancedOrders(
  legs: readonly ProgramLeg[],
  fills: Readonly<Record<string, LegFill>>,
  quotes: Readonly<Record<string, Quote>>,
  tolerance: number,
  participation?: number
): LegOrder[] {
  const slowest = Math.min(...legs.map((l) => completion(l, legOf(fills, l.leg))));
  return legs.flatMap((l) => {
    const quantity = legAllowance(l, legOf(fills, l.leg), slowest, tolerance);
    if (quantity <= 0 || !quotes[l.asset]) return [];
    const { leg, asset, side, limitPrice } = l;
    return [{ leg, asset, side, quantity, limitPrice, participation }];
  });
}

/** Every leg has filled and nothing is in flight. */
export const programDone = (
  legs: readonly ProgramLeg[],
  fills: Readonly<Record<string, LegFill>>
): boolean =>
  legs.every((l) => {
    const fill = legOf(fills, l.leg);
    return fill.qty >= l.quantity && !fill.inFlight;
  });

/** A percentage parameter as a fraction, or `fallback` if unset. */
export const fractionParam = (params: PluginParamValues, key: string, fallback: number): number =>
  (numberParam(params, key) ?? fallback) / 100;

export function decideProgram<S>(
  legs: readonly ProgramLeg[],
  fills: Readonly<Record<string, LegFill>>,
  quotes: Readonly<Record<string, Quote>>,
  options: { readonly tolerance: number; readonly participation?: number },
  state: S
): LegDecision<S> {
  if (legs.length < 2) return { end: { reason: "stopped", note: "no other legs" }, state };
  if (programDone(legs, fills)) {
    return { end: { reason: "complete", note: "all legs filled" }, state };
  }
  return {
    send: balancedOrders(legs, fills, quotes, options.tolerance, options.participation),
    state,
  };
}
