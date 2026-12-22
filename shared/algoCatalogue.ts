import type { PluginStrategy } from "./primitives.ts";

/**
 * Parameters and descriptions of the strategies that run inside the algo-host service.
 * The order ticket builds its fields from these specs and the host validates against them,
 * so adding a plugin strategy needs no hand-written ticket UI (ADR 0019).
 */

export type AlgoFamily = "execution" | "signal" | "market-making" | "multi-leg";

interface ParamBase {
  readonly key: string;
  readonly label: string;
  readonly help: string;
}

export interface NumberParamSpec extends ParamBase {
  readonly kind: "number";
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit?: string;
  /** When true, an empty field is allowed and the parameter is left out. */
  readonly optional?: boolean;
}

export interface ChoiceParamSpec extends ParamBase {
  readonly kind: "choice";
  readonly default: string;
  readonly choices: readonly { readonly value: string; readonly label: string }[];
}

export type ParamSpec = NumberParamSpec | ChoiceParamSpec;

export interface PluginAlgoSpec {
  readonly strategy: PluginStrategy;
  readonly title: string;
  readonly family: AlgoFamily;
  readonly summary: string;
  readonly params: readonly ParamSpec[];
}

export const PLUGIN_ALGO_CATALOGUE: Readonly<Record<PluginStrategy, PluginAlgoSpec>> = {
  PEG: {
    strategy: "PEG",
    title: "Pegged",
    family: "execution",
    summary:
      "Keeps one child order pegged to the same-side best (primary), the mid or the far side (market), repricing as the market moves.",
    params: [
      {
        key: "pegType",
        kind: "choice",
        label: "Peg to",
        default: "MID",
        choices: [
          { value: "PRIMARY", label: "Primary (same side)" },
          { value: "MID", label: "Mid" },
          { value: "MARKET", label: "Market (far side)" },
        ],
        help: "Reference price the child is pegged to.",
      },
      {
        key: "offsetBps",
        kind: "number",
        label: "Offset",
        unit: "bps",
        default: 0,
        min: 0,
        max: 50,
        help: "Distance from the reference price, always in the passive direction.",
      },
      {
        key: "repriceSecs",
        kind: "number",
        label: "Reprice every",
        unit: "s",
        default: 5,
        min: 1,
        max: 60,
        help: "Minimum time between child orders.",
      },
    ],
  },
  STOP: {
    strategy: "STOP",
    title: "Stop / stop-limit",
    family: "execution",
    summary:
      "Waits until the market trades through the stop price, then works the order at the market or at a limit offset from the stop.",
    params: [
      {
        key: "stopPrice",
        kind: "number",
        label: "Stop price",
        default: 0,
        min: 0.0001,
        max: 1_000_000,
        step: 0.01,
        help: "A buy triggers at or above this price, a sell at or below it.",
      },
      {
        key: "limitOffsetBps",
        kind: "number",
        label: "Limit offset",
        unit: "bps",
        default: 0,
        min: 0,
        max: 500,
        help: "0 sends market-priced children once triggered; above 0 caps the price at the stop plus this offset.",
      },
    ],
  },
  TRAILING_STOP: {
    strategy: "TRAILING_STOP",
    title: "Trailing stop",
    family: "execution",
    summary:
      "Tracks the best price since arrival and triggers when the market reverses by the trail distance.",
    params: [
      {
        key: "trailBps",
        kind: "number",
        label: "Trail",
        unit: "bps",
        default: 100,
        min: 1,
        max: 2_000,
        help: "Reversal from the best price that triggers the order.",
      },
      {
        key: "activationPrice",
        kind: "number",
        label: "Activate at",
        default: 0,
        min: 0.0001,
        max: 1_000_000,
        step: 0.01,
        optional: true,
        help: "Optional: start trailing only once the market reaches this price. Empty trails from arrival.",
      },
    ],
  },
  ADAPTIVE: {
    strategy: "ADAPTIVE",
    title: "Adaptive limit",
    family: "execution",
    summary:
      "Starts passive and walks its limit towards the far side as time passes or fills fall behind schedule, never beyond the order's limit price.",
    params: [
      {
        key: "urgency",
        kind: "number",
        label: "Urgency",
        default: 50,
        min: 0,
        max: 100,
        help: "50 is neutral pace; 100 walks twice as fast, 25 half as fast.",
      },
      {
        key: "startOffsetBps",
        kind: "number",
        label: "Start passive by",
        unit: "bps",
        default: 5,
        min: 0,
        max: 100,
        help: "How far inside the mid the first child is priced.",
      },
    ],
  },
  CLOSE: {
    strategy: "CLOSE",
    title: "Target close",
    family: "execution",
    summary:
      "Holds back until a window before the close, then works the order on a schedule that finishes by the close, sending what is left into the closing auction.",
    params: [
      {
        key: "windowMinutes",
        kind: "number",
        label: "Start before close",
        unit: "min",
        default: 30,
        min: 1,
        max: 120,
        help: "How long before the close to start. Set the order's duration to reach the close.",
      },
    ],
  },
  OPEN: {
    strategy: "OPEN",
    title: "Participate in the open",
    family: "execution",
    summary:
      "Sends a share of the order as continuous trading opens (or on arrival, if later), then finishes the rest on a schedule that slows over time.",
    params: [
      {
        key: "openingPct",
        kind: "number",
        label: "At the open",
        unit: "%",
        default: 30,
        min: 0,
        max: 100,
        help: "Share of the order sent as soon as continuous trading opens.",
      },
      {
        key: "completionMinutes",
        kind: "number",
        label: "Finish within",
        unit: "min",
        default: 30,
        min: 1,
        max: 240,
        help: "Time over which the remainder is worked, most of it early.",
      },
    ],
  },
  LIQUIDITY_SEEKING: {
    strategy: "LIQUIDITY_SEEKING",
    title: "Liquidity seeking",
    family: "execution",
    summary:
      "Waits for displayed liquidity within a tolerance of the mid and takes a share of it when it appears, skipping slivers too small to be worth taking.",
    params: [
      {
        key: "maxTakePct",
        kind: "number",
        label: "Take up to",
        unit: "%",
        default: 50,
        min: 1,
        max: 100,
        help: "Share of the displayed size within tolerance to take each time.",
      },
      {
        key: "minFillQty",
        kind: "number",
        label: "Minimum take",
        default: 100,
        min: 1,
        max: 1_000_000,
        help: "Ignore displayed liquidity smaller than this, unless less than this is left.",
      },
      {
        key: "toleranceBps",
        kind: "number",
        label: "Tolerance",
        unit: "bps",
        default: 5,
        min: 0,
        max: 100,
        help: "How far beyond the mid it will pay.",
      },
    ],
  },
  LADDER: {
    strategy: "LADDER",
    title: "Price ladder",
    family: "execution",
    summary:
      "Splits the order into equal rungs at evenly spaced prices and fills each rung as the market reaches it, moving the ladder if the market runs away.",
    params: [
      {
        key: "levels",
        kind: "number",
        label: "Rungs",
        default: 5,
        min: 2,
        max: 20,
        help: "Number of equal-sized rungs.",
      },
      {
        key: "spacingBps",
        kind: "number",
        label: "Spacing",
        unit: "bps",
        default: 20,
        min: 1,
        max: 500,
        help: "Distance between rungs, in the passive direction.",
      },
    ],
  },
};

export type PluginParamValues = Readonly<Record<string, number | string>>;

export function isPluginStrategy(strategy: string | undefined): strategy is PluginStrategy {
  return strategy !== undefined && strategy in PLUGIN_ALGO_CATALOGUE;
}

export function defaultPluginParams(strategy: PluginStrategy): PluginParamValues {
  return Object.fromEntries(
    PLUGIN_ALGO_CATALOGUE[strategy].params
      .filter((p) => !(p.kind === "number" && p.optional))
      .map((p) => [p.key, p.default])
  );
}

export type ParamCheck =
  | { readonly ok: true; readonly values: PluginParamValues }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Validates raw values (numbers or strings from a form or the wire) against a strategy's specs. */
export function checkPluginParams(
  strategy: PluginStrategy,
  raw: Readonly<Record<string, unknown>>
): ParamCheck {
  const results = PLUGIN_ALGO_CATALOGUE[strategy].params.map((spec) =>
    checkParam(spec, raw[spec.key])
  );
  const errors = results.flatMap((r) => ("error" in r ? [r.error] : []));
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: Object.fromEntries(
      results.flatMap((r) => ("value" in r && r.value !== undefined ? [[r.key, r.value]] : []))
    ),
  };
}

type ParamResult =
  | { readonly key: string; readonly value: number | string | undefined }
  | { readonly key: string; readonly error: string };

function checkParam(spec: ParamSpec, raw: unknown): ParamResult {
  const blank = raw === undefined || raw === null || raw === "";
  if (spec.kind === "choice") {
    if (blank) return { key: spec.key, value: spec.default };
    const value = String(raw);
    return spec.choices.some((c) => c.value === value)
      ? { key: spec.key, value }
      : { key: spec.key, error: `${spec.label}: choose one of the listed options` };
  }
  if (blank) {
    return spec.optional
      ? { key: spec.key, value: undefined }
      : { key: spec.key, error: `${spec.label}: required` };
  }
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return { key: spec.key, error: `${spec.label}: must be a number` };
  if (value < spec.min || value > spec.max) {
    return { key: spec.key, error: `${spec.label}: must be between ${spec.min} and ${spec.max}` };
  }
  return { key: spec.key, value };
}
