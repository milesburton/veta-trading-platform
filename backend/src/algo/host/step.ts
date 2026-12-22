import type { PluginParamValues } from "#veta/algo-catalogue";
import {
  classifyOrder,
  type InFlightChild,
  type OrderProgress,
  remainingQty,
  settleInFlight,
} from "../fill-progress.ts";
import {
  type AlgoPlugin,
  EMPTY_MARKET,
  type MarketContext,
  type Quote,
  type WorkingOrder,
} from "./plugin.ts";
import { tighterLimit } from "./plugin.ts";
import { EMPTY_SIGNALS, type SignalContext } from "./signals.ts";

/** One working parent order inside the host. Replaced, never mutated. */
export interface OrderRuntime {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly state: unknown;
  readonly inFlight: InFlightChild | null;
  readonly childCount: number;
  readonly lastDecisionAt: number;
}

export interface ChildPlan {
  readonly childId: string;
  readonly quantity: number;
  readonly limitPrice?: number;
  readonly sliceIndex: number;
}

export type StepResult =
  | { readonly kind: "complete"; readonly progress: OrderProgress }
  | { readonly kind: "expired"; readonly progress: OrderProgress | null }
  | { readonly kind: "working"; readonly runtime: OrderRuntime; readonly child?: ChildPlan };

const PRICE_DECIMALS = 4;

const round = (price: number): number => Number(price.toFixed(PRICE_DECIMALS));

/** The child's limit after the parent's own limit is applied: never beyond it. */
export function childLimit(
  order: WorkingOrder,
  pluginLimit: number | undefined
): number | undefined {
  if (order.limitPrice === undefined)
    return pluginLimit === undefined ? undefined : round(pluginLimit);
  if (pluginLimit === undefined) return order.limitPrice;
  return round(tighterLimit(pluginLimit, order.limitPrice, order.side));
}

export function startRuntime(
  order: WorkingOrder,
  params: PluginParamValues,
  plugin: AlgoPlugin<unknown>,
  quote: Quote
): OrderRuntime {
  return {
    order,
    params,
    state: plugin.initialState(order, params, quote, order.receivedAt),
    inFlight: null,
    childCount: 0,
    lastDecisionAt: 0,
  };
}

/**
 * One evaluation of one order. Pure: the caller reads progress and the quote, then publishes
 * whatever child this returns and stores the new runtime.
 */
export function step(
  runtime: OrderRuntime,
  plugin: AlgoPlugin<unknown>,
  progress: OrderProgress | null,
  quote: Quote | null,
  depthCap: number,
  now: number,
  market: MarketContext = EMPTY_MARKET,
  signals: SignalContext = EMPTY_SIGNALS
): StepResult {
  const outcome = classifyOrder(runtime.order, progress, now);
  if (outcome === "complete" && progress) return { kind: "complete", progress };
  if (outcome === "expired") return { kind: "expired", progress };

  // Without the journal or a price, wait: never send blind.
  if (!progress || !quote) return { kind: "working", runtime };
  if (now - runtime.lastDecisionAt < plugin.minIntervalMs) return { kind: "working", runtime };

  const inFlight = settleInFlight(runtime.inFlight, progress, now);
  const settled = { ...runtime, inFlight };
  if (inFlight) return { kind: "working", runtime: settled };

  const remaining = remainingQty(runtime.order.quantity, progress, null);
  if (remaining <= 0) return { kind: "working", runtime: settled };

  const decision = plugin.decide({
    order: runtime.order,
    params: runtime.params,
    quote,
    market,
    signals,
    filledQty: progress.filledQty,
    remaining,
    now,
    state: runtime.state,
  });
  const decided = { ...settled, state: decision.state, lastDecisionAt: now };
  if (decision.action === "wait") return { kind: "working", runtime: decided };

  const quantity = Math.floor(Math.min(decision.quantity, remaining, depthCap));
  if (quantity <= 0) return { kind: "working", runtime: decided };

  const sliceIndex = runtime.childCount;
  const childId = `${runtime.order.orderId}-${runtime.order.strategy.toLowerCase()}-${sliceIndex + 1}`;
  return {
    kind: "working",
    runtime: {
      ...decided,
      inFlight: { childId, quantity, sentAt: now },
      childCount: sliceIndex + 1,
    },
    child: {
      childId,
      quantity,
      limitPrice: childLimit(runtime.order, decision.limitPrice),
      sliceIndex,
    },
  };
}
