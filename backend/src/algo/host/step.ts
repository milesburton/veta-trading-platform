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
  type DarkProbe,
  type Decision,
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
  /** Set for a dark probe: rest in DARK1 until `expiresAt`, executing at least `minQty`. */
  readonly dark?: { readonly expiresAt: number; readonly minQty: number };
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

/** A dark probe needs a limit price: the pool crosses at the mid only within it. */
function darkPlan(
  probe: DarkProbe | undefined,
  limitPrice: number | undefined,
  now: number
): ChildPlan["dark"] {
  if (!probe || limitPrice === undefined) return undefined;
  return { expiresAt: now + probe.restMs, minQty: probe.minQty };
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

/** What a decision sees besides the runtime and plugin. */
interface StepInputs {
  readonly progress: OrderProgress;
  readonly quote: Quote;
  readonly depthCap: number;
  readonly now: number;
  readonly market: MarketContext;
  readonly signals: SignalContext;
}

const stillWorking = (runtime: OrderRuntime): StepResult => ({ kind: "working", runtime });

/** The journal's progress and a price, once the plugin's pace allows a decision. */
function readyInputs(
  runtime: OrderRuntime,
  plugin: AlgoPlugin<unknown>,
  progress: OrderProgress | null,
  quote: Quote | null,
  now: number
): { progress: OrderProgress; quote: Quote } | null {
  // Without the journal or a price, wait: never send blind.
  if (!progress || !quote) return null;
  return now - runtime.lastDecisionAt < plugin.minIntervalMs ? null : { progress, quote };
}

/** The child for a "send" decision, and the runtime with it in flight. */
function sendChild(
  decided: OrderRuntime,
  decision: Extract<Decision<unknown>, { action: "send" }>,
  quantity: number,
  now: number
): StepResult {
  const sliceIndex = decided.childCount;
  const childId = `${decided.order.orderId}-${decided.order.strategy.toLowerCase()}-${sliceIndex + 1}`;
  const limitPrice = childLimit(decided.order, decision.limitPrice);
  const dark = darkPlan(decision.dark, limitPrice, now);
  return {
    kind: "working",
    runtime: {
      ...decided,
      inFlight: { childId, quantity, sentAt: now, restsUntil: dark?.expiresAt },
      childCount: sliceIndex + 1,
    },
    child: { childId, quantity, limitPrice, sliceIndex, dark },
  };
}

function decideNext(
  settled: OrderRuntime,
  plugin: AlgoPlugin<unknown>,
  inputs: StepInputs,
  remaining: number
): StepResult {
  const { progress, quote, market, signals, now } = inputs;
  const decision = plugin.decide({
    order: settled.order,
    params: settled.params,
    quote,
    market,
    signals,
    filledQty: progress.filledQty,
    remaining,
    now,
    state: settled.state,
  });
  const decided = { ...settled, state: decision.state, lastDecisionAt: now };
  if (decision.action === "wait") return stillWorking(decided);

  const quantity = Math.floor(Math.min(decision.quantity, remaining, inputs.depthCap));
  return quantity <= 0 ? stillWorking(decided) : sendChild(decided, decision, quantity, now);
}

function workOrder(
  runtime: OrderRuntime,
  plugin: AlgoPlugin<unknown>,
  inputs: StepInputs
): StepResult {
  const inFlight = settleInFlight(runtime.inFlight, inputs.progress, inputs.now);
  const settled = { ...runtime, inFlight };
  if (inFlight) return stillWorking(settled);

  const remaining = remainingQty(runtime.order.quantity, inputs.progress, null);
  return remaining <= 0 ? stillWorking(settled) : decideNext(settled, plugin, inputs, remaining);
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

  const ready = readyInputs(runtime, plugin, progress, quote, now);
  return ready
    ? workOrder(runtime, plugin, { ...ready, depthCap, now, market, signals })
    : stillWorking(runtime);
}
