import type { PluginParamValues } from "#veta/algo-catalogue";
import type { PluginStrategy } from "#veta/primitives";
import {
  type EndReason,
  type InFlightChild,
  type OrderProgress,
  settleInFlight,
} from "../fill-progress.ts";
import type { Quote, Side, WorkingOrder } from "./plugin.ts";

/**
 * Linked-leg plugins (ADR 0021): strategies whose parent works several legs at once, each with
 * its own side and asset, such as BRACKET (an entry and two exits) and OCO (two alternatives).
 * The plugin says which legs to send now and when the order is finished; the host keeps at most
 * one child in flight per leg, works out each leg's fills from the journal and ends the order.
 */

export interface LegFill {
  /** Shares filled across the leg's children. */
  readonly qty: number;
  /** Average fill price, 0 until a fill with a price is in. */
  readonly avgPrice: number;
  readonly inFlight: boolean;
}

const NO_FILL: LegFill = { qty: 0, avgPrice: 0, inFlight: false };

export interface LegOrder {
  readonly leg: string;
  readonly asset: string;
  readonly side: Side;
  readonly quantity: number;
  /** Omit to send at the market. Unlike slicing plugins, the parent's limit is not applied. */
  readonly limitPrice?: number;
  /** Largest share of the asset's visible depth the child may take; the host default if unset. */
  readonly participation?: number;
}

export interface LegInput<S> {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  /** Quotes for the plugin's assets that have a price. */
  readonly quotes: Readonly<Record<string, Quote>>;
  /** Fills by leg, for legs that have sent a child. */
  readonly legs: Readonly<Record<string, LegFill>>;
  readonly now: number;
  readonly state: S;
}

export interface LegDecision<S> {
  readonly send?: readonly LegOrder[];
  /** Set to finish the order once its children settle. */
  readonly end?: { readonly reason: EndReason; readonly note: string };
  readonly state: S;
}

export interface LegPlugin<S> {
  readonly kind: "legs";
  readonly strategy: PluginStrategy;
  readonly minIntervalMs: number;
  /** Every asset the order may trade. */
  assets(order: WorkingOrder, params: PluginParamValues): readonly string[];
  initialState(order: WorkingOrder, params: PluginParamValues): S;
  decide(input: LegInput<S>): LegDecision<S>;
}

/** Most shares one child in `asset` may be, given its share of visible depth. */
export type DepthCap = (asset: string, participation?: number) => number;

export interface LegRuntime {
  readonly order: WorkingOrder;
  readonly params: PluginParamValues;
  readonly state: unknown;
  /** The child in flight, by leg. */
  readonly inFlight: Readonly<Record<string, InFlightChild>>;
  /** The leg of every child sent, by child id. */
  readonly childLegs: Readonly<Record<string, string>>;
  readonly childCount: number;
  readonly lastDecisionAt: number;
  readonly end: { readonly reason: EndReason; readonly note: string } | null;
}

export interface LegChild extends LegOrder {
  readonly childId: string;
  readonly sliceIndex: number;
}

export type LegStepResult =
  | { readonly kind: "expired" }
  | { readonly kind: "ended"; readonly reason: EndReason; readonly note: string }
  | {
      readonly kind: "working";
      readonly runtime: LegRuntime;
      readonly children: readonly LegChild[];
    };

/** The fill of `leg`, or no fill if it has sent nothing yet. */
export const legOf = (legs: Readonly<Record<string, LegFill>>, leg: string): LegFill =>
  legs[leg] ?? NO_FILL;

export function startLegRuntime(
  order: WorkingOrder,
  params: PluginParamValues,
  plugin: LegPlugin<unknown>
): LegRuntime {
  return {
    order,
    params,
    state: plugin.initialState(order, params),
    inFlight: {},
    childLegs: {},
    childCount: 0,
    lastDecisionAt: 0,
    end: null,
  };
}

const working = (runtime: LegRuntime, children: readonly LegChild[] = []): LegStepResult => ({
  kind: "working",
  runtime,
  children,
});

function settleAll(
  inFlight: LegRuntime["inFlight"],
  progress: OrderProgress,
  now: number
): LegRuntime["inFlight"] {
  return Object.fromEntries(
    Object.entries(inFlight).flatMap(([leg, child]) => {
      const settled = settleInFlight(child, progress, now);
      return settled ? [[leg, settled]] : [];
    })
  );
}

function legFill(
  leg: string,
  runtime: Pick<LegRuntime, "childLegs" | "inFlight">,
  progress: OrderProgress
): LegFill {
  const own = Object.keys(runtime.childLegs)
    .filter((childId) => runtime.childLegs[childId] === leg)
    .flatMap((childId) => progress.children[childId] ?? []);
  const qty = own.reduce((sum, c) => sum + c.qty, 0);
  const fillQty = own.reduce((sum, c) => sum + c.fillQty, 0);
  const notional = own.reduce((sum, c) => sum + c.notional, 0);
  return { qty, avgPrice: fillQty > 0 ? notional / fillQty : 0, inFlight: leg in runtime.inFlight };
}

/** Fills by leg for every leg that has sent a child. */
export function legFills(
  runtime: Pick<LegRuntime, "childLegs" | "inFlight">,
  progress: OrderProgress
): Record<string, LegFill> {
  const legs = new Set(Object.values(runtime.childLegs));
  return Object.fromEntries([...legs].map((leg) => [leg, legFill(leg, runtime, progress)]));
}

const round = (price: number): number => Number(price.toFixed(4));

const sendable = (wanted: LegOrder, busy: ReadonlySet<string>): boolean =>
  !busy.has(wanted.leg) && (wanted.limitPrice === undefined || wanted.limitPrice > 0);

/** Children for the legs the plugin wants, one per leg, skipping legs already in flight. */
export function planChildren(
  runtime: LegRuntime,
  wanted: readonly LegOrder[],
  depthCap: DepthCap
): LegChild[] {
  const busy = new Set(Object.keys(runtime.inFlight));
  return wanted.reduce<LegChild[]>((children, w) => {
    const quantity = Math.floor(Math.min(w.quantity, depthCap(w.asset, w.participation)));
    if (quantity <= 0 || !sendable(w, busy)) return children;
    busy.add(w.leg);
    const sliceIndex = runtime.childCount + children.length;
    const childId = `${runtime.order.orderId}-${runtime.order.strategy.toLowerCase()}-${w.leg}-${sliceIndex + 1}`;
    const limitPrice = w.limitPrice === undefined ? undefined : round(w.limitPrice);
    return [...children, { ...w, quantity, limitPrice, childId, sliceIndex }];
  }, []);
}

function withChildren(runtime: LegRuntime, children: readonly LegChild[], now: number): LegRuntime {
  return {
    ...runtime,
    inFlight: {
      ...runtime.inFlight,
      ...Object.fromEntries(
        children.map((c) => [c.leg, { childId: c.childId, quantity: c.quantity, sentAt: now }])
      ),
    },
    childLegs: {
      ...runtime.childLegs,
      ...Object.fromEntries(children.map((c) => [c.childId, c.leg])),
    },
    childCount: runtime.childCount + children.length,
  };
}

/** An ending order waits for its children in flight to settle, so no fill goes unseen. */
const finishing = (runtime: LegRuntime, end: NonNullable<LegRuntime["end"]>): LegStepResult =>
  Object.keys(runtime.inFlight).length === 0
    ? { kind: "ended", reason: end.reason, note: end.note }
    : working(runtime);

function decideLegs(
  runtime: LegRuntime,
  plugin: LegPlugin<unknown>,
  progress: OrderProgress,
  quotes: Readonly<Record<string, Quote>>,
  depthCap: DepthCap,
  now: number
): LegStepResult {
  if (now - runtime.lastDecisionAt < plugin.minIntervalMs) return working(runtime);
  const decision = plugin.decide({
    order: runtime.order,
    params: runtime.params,
    quotes,
    legs: legFills(runtime, progress),
    now,
    state: runtime.state,
  });
  const decided = { ...runtime, state: decision.state, lastDecisionAt: now };
  if (decision.end) return working({ ...decided, end: decision.end });
  const children = planChildren(decided, decision.send ?? [], depthCap);
  return working(withChildren(decided, children, now), children);
}

/** One evaluation of one linked-leg order. Pure, like `step`. */
export function legStep(
  runtime: LegRuntime,
  plugin: LegPlugin<unknown>,
  progress: OrderProgress | null,
  quotes: Readonly<Record<string, Quote>>,
  depthCap: DepthCap,
  now: number
): LegStepResult {
  if (now >= runtime.order.expiresAt) return { kind: "expired" };
  // Without the journal, wait: never send blind.
  if (!progress) return working(runtime);
  const settled = { ...runtime, inFlight: settleAll(runtime.inFlight, progress, now) };
  return settled.end
    ? finishing(settled, settled.end)
    : decideLegs(settled, plugin, progress, quotes, depthCap, now);
}
