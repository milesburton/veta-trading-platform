import type { PluginParamValues } from "#veta/algo-catalogue";
import { type LegFill, type LegOrder, type LegPlugin, legOf } from "../legs.ts";
import { farSide, numberParam, type Quote, withinLimit, type WorkingOrder } from "../plugin.ts";
import { stopTriggered } from "./stop.ts";

/**
 * OCO: one-cancels-other (ADR 0021).
 *
 * Two alternative orders for the parent's quantity on the parent's side. The first is a limit at
 * the parent's limit price; the second is a stop or a limit at its own price. Neither rests: a
 * limit leg sends once the market reaches its price, a stop leg sends at the market once the mid
 * trades through its price. The first leg to fill is the one that works the rest of the order,
 * and the other is never sent again. Only one child is in flight at a time, so both legs cannot
 * fill together.
 */

export const FIRST = "first";
export const SECOND = "second";

type LegId = typeof FIRST | typeof SECOND;

interface LegPlan {
  readonly leg: LegId;
  readonly triggered: boolean;
  readonly limitPrice?: number;
}

const limitReached = (quote: Quote, order: WorkingOrder, price: number): boolean =>
  withinLimit(farSide(quote, order.side), price, order.side);

function secondLeg(order: WorkingOrder, params: PluginParamValues, quote: Quote): LegPlan {
  const price = numberParam(params, "secondPrice") ?? 0;
  if (params.secondType === "LIMIT") {
    return { leg: SECOND, triggered: limitReached(quote, order, price), limitPrice: price };
  }
  return { leg: SECOND, triggered: stopTriggered(quote, order.side, price) };
}

/** The leg that filled first, if either has. */
const lockedLeg = (first: LegFill, second: LegFill): LegId | null => {
  if (first.qty > 0) return FIRST;
  return second.qty > 0 ? SECOND : null;
};

function chosenLeg(
  order: WorkingOrder,
  params: PluginParamValues,
  quote: Quote,
  locked: LegId | null
): LegPlan | undefined {
  const limit = order.limitPrice ?? 0;
  const plans: LegPlan[] = [
    { leg: FIRST, triggered: limitReached(quote, order, limit), limitPrice: limit },
    secondLeg(order, params, quote),
  ];
  return plans.find((p) => p.triggered && (locked === null || locked === p.leg));
}

const ordersFor = (order: WorkingOrder, plan: LegPlan | undefined, quantity: number): LegOrder[] =>
  plan
    ? [
        {
          leg: plan.leg,
          asset: order.asset,
          side: order.side,
          quantity,
          limitPrice: plan.limitPrice,
        },
      ]
    : [];

type OcoDecision = ReturnType<LegPlugin<Record<string, never>>["decide"]>;

function decideOco(
  input: Parameters<LegPlugin<Record<string, never>>["decide"]>[0],
  quote: Quote
): OcoDecision {
  const { order, params, legs, state } = input;
  const first = legOf(legs, FIRST);
  const second = legOf(legs, SECOND);
  if (first.inFlight || second.inFlight) return { state };
  const filled = first.qty + second.qty;
  if (filled >= order.quantity) return { end: { reason: "complete", note: "filled" }, state };
  const plan = chosenLeg(order, params, quote, lockedLeg(first, second));
  return { send: ordersFor(order, plan, order.quantity - filled), state };
}

export const ocoPlugin: LegPlugin<Record<string, never>> = {
  kind: "legs",
  strategy: "OCO",
  minIntervalMs: 500,
  assets: (order) => [order.asset],
  initialState: () => ({}),
  decide: (input) => {
    const { order, quotes, state } = input;
    if (order.limitPrice === undefined) {
      return { end: { reason: "stopped", note: "OCO needs a limit price" }, state };
    }
    const quote = quotes[order.asset];
    return quote ? decideOco(input, quote) : { state };
  },
};
