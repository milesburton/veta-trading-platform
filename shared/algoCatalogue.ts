import { parseLegs, SYMBOL_PATTERN } from "./multiLeg.ts";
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

/** An upper-case ticker, such as the second symbol of a pair. */
export interface SymbolParamSpec extends ParamBase {
  readonly kind: "symbol";
  readonly default: string;
}

/** Basket legs as text, `SYMBOL:SIDE:QUANTITY` separated by commas (see `parseLegs`). */
export interface LegsParamSpec extends ParamBase {
  readonly kind: "legs";
  readonly default: string;
  readonly placeholder: string;
}

export type ParamSpec = NumberParamSpec | ChoiceParamSpec | SymbolParamSpec | LegsParamSpec;

export interface PluginAlgoSpec {
  readonly strategy: PluginStrategy;
  readonly title: string;
  readonly family: AlgoFamily;
  readonly summary: string;
  readonly params: readonly ParamSpec[];
  /**
   * Children buy and sell (market making): the parent's quantity is the inventory limit, its
   * side and limit price are not used, and it is never complete by quantity traded (ADR 0020).
   */
  readonly twoSided?: boolean;
  /** The order's limit price is part of the strategy (OCO's first leg), so it is required. */
  readonly needsLimitPrice?: boolean;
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
      "Rests the order in the dark pool for a few seconds first, then waits for displayed liquidity within a tolerance of the mid and takes a share of it when it appears, skipping slivers too small to be worth taking.",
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
      {
        key: "darkProbeSeconds",
        kind: "number",
        label: "Dark probe",
        unit: "s",
        default: 5,
        min: 0,
        max: 60,
        help: "How long to rest the remainder in the dark pool before taking lit liquidity. 0 skips the dark pool.",
      },
      {
        key: "darkMinQty",
        kind: "number",
        label: "Minimum dark fill",
        default: 500,
        min: 1,
        max: 1_000_000,
        help: "Smallest execution accepted in the dark pool. Less than this left is not probed.",
      },
      {
        key: "darkRetrySeconds",
        kind: "number",
        label: "Probe again after",
        unit: "s",
        default: 30,
        min: 5,
        max: 600,
        help: "Time between dark probes while the order works.",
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
  MEAN_REVERSION: {
    strategy: "MEAN_REVERSION",
    title: "Mean reversion",
    family: "signal",
    summary:
      "Works the order only while the price is stretched from its moving average in the order's favour (below it for a buy, above it for a sell), then takes a share of market volume.",
    params: [
      {
        key: "lookbackMinutes",
        kind: "number",
        label: "Moving average over",
        unit: "min",
        default: 20,
        min: 2,
        max: 120,
        help: "Length of the moving average and the spread of prices around it.",
      },
      {
        key: "entryZ",
        kind: "number",
        label: "Entry z-score",
        default: 1.5,
        min: 0.5,
        max: 4,
        step: 0.1,
        help: "How many standard deviations from the average the price must be before the order trades.",
      },
      {
        key: "maxParticipationPct",
        kind: "number",
        label: "Max participation",
        unit: "%",
        default: 10,
        min: 1,
        max: 50,
        help: "Largest share of market volume taken while the signal holds.",
      },
    ],
  },
  BREAKOUT: {
    strategy: "BREAKOUT",
    title: "Breakout",
    family: "signal",
    summary:
      "Waits for the price to clear the recent high (for a buy) or low (for a sell) by a threshold, then trades aggressively while the price holds beyond it.",
    params: [
      {
        key: "lookbackMinutes",
        kind: "number",
        label: "Range over",
        unit: "min",
        default: 15,
        min: 2,
        max: 120,
        help: "Period whose high and low define the range.",
      },
      {
        key: "breakoutBps",
        kind: "number",
        label: "Breakout by",
        unit: "bps",
        default: 10,
        min: 1,
        max: 200,
        help: "How far beyond the range the price must go.",
      },
      {
        key: "cooldownSecs",
        kind: "number",
        label: "Cooldown",
        unit: "s",
        default: 60,
        min: 0,
        max: 600,
        help: "Time to wait after a breakout fails before looking for another.",
      },
    ],
  },
  VWAP_REVERSION: {
    strategy: "VWAP_REVERSION",
    title: "VWAP reversion",
    family: "signal",
    summary:
      "Trades only while the price is better than the session VWAP by a margin (below it for a buy, above it for a sell), pausing otherwise, and catches up evenly near expiry.",
    params: [
      {
        key: "marginBps",
        kind: "number",
        label: "Margin",
        unit: "bps",
        default: 5,
        min: 0,
        max: 200,
        help: "How far the price must beat VWAP.",
      },
      {
        key: "catchUpMinutes",
        kind: "number",
        label: "Catch up in last",
        unit: "min",
        default: 5,
        min: 0,
        max: 60,
        help: "Before expiry, finish the order evenly whatever the price. 0 turns catch-up off.",
      },
      {
        key: "maxParticipationPct",
        kind: "number",
        label: "Max participation",
        unit: "%",
        default: 10,
        min: 1,
        max: 50,
        help: "Largest share of market volume taken while the signal holds.",
      },
    ],
  },
  EVENT_DRIVEN: {
    strategy: "EVENT_DRIVEN",
    title: "Event driven",
    family: "signal",
    summary:
      "Works the order evenly, stands aside around scheduled events for the symbol (earnings, dividends) and accelerates or holds when news sentiment crosses a threshold.",
    params: [
      {
        key: "blackoutMinutes",
        kind: "number",
        label: "Blackout",
        unit: "min",
        default: 15,
        min: 0,
        max: 240,
        help: "Minutes either side of a scheduled event in which the order does not trade.",
      },
      {
        key: "sentimentThreshold",
        kind: "number",
        label: "Sentiment threshold",
        default: 0.5,
        min: 0.05,
        max: 1,
        step: 0.05,
        help: "Strength of news sentiment (0 to 1) that counts as a signal.",
      },
      {
        key: "onSignal",
        kind: "choice",
        label: "On a signal",
        default: "ACCELERATE",
        choices: [
          { value: "ACCELERATE", label: "Speed up if favourable" },
          { value: "HOLD", label: "Pause until it fades" },
        ],
        help: "While sentiment is beyond the threshold: speed up when it favours the order and pause when it is against, or pause either way.",
      },
    ],
  },
  SENTIMENT: {
    strategy: "SENTIMENT",
    title: "News sentiment",
    family: "signal",
    summary:
      "Paces the order on news sentiment for the symbol: faster when the news favours the order, slower when it goes against it, within a minimum and maximum pace.",
    params: [
      {
        key: "minPacePct",
        kind: "number",
        label: "Minimum pace",
        unit: "%/min",
        default: 2,
        min: 0,
        max: 50,
        help: "Share of the order per minute when news is strongly against it.",
      },
      {
        key: "maxPacePct",
        kind: "number",
        label: "Maximum pace",
        unit: "%/min",
        default: 20,
        min: 1,
        max: 100,
        help: "Share of the order per minute when news strongly favours it.",
      },
      {
        key: "halfLifeMinutes",
        kind: "number",
        label: "Sentiment half-life",
        unit: "min",
        default: 10,
        min: 1,
        max: 120,
        help: "How quickly old news loses its weight.",
      },
    ],
  },
  MARKET_MAKER: {
    strategy: "MARKET_MAKER",
    title: "Market maker",
    family: "market-making",
    twoSided: true,
    summary:
      "Quotes a bid and an ask around the mid, moving both against the inventory it holds. The order's quantity is the most it may hold long or short; side and limit price are not used. It stops at the loss limit.",
    params: [
      {
        key: "spreadBps",
        kind: "number",
        label: "Spread",
        unit: "bps",
        default: 10,
        min: 1,
        max: 200,
        help: "Distance between the bid and the ask.",
      },
      {
        key: "quoteSize",
        kind: "number",
        label: "Quote size",
        unit: "shares",
        default: 100,
        min: 1,
        max: 100_000,
        help: "Size of each bid and ask.",
      },
      {
        key: "skewFactor",
        kind: "number",
        label: "Inventory skew",
        default: 0.5,
        min: 0,
        max: 2,
        step: 0.1,
        help: "How far quotes move against inventory: at 1, a full long position moves both quotes down by half the spread.",
      },
      {
        key: "lossLimit",
        kind: "number",
        label: "Loss limit",
        unit: "USD",
        default: 1_000,
        min: 0,
        max: 1_000_000,
        help: "Stop quoting once the loss, with inventory valued at the mid, reaches this. 0 turns it off.",
      },
      {
        key: "quoteSecs",
        kind: "number",
        label: "Requote every",
        unit: "s",
        default: 5,
        min: 1,
        max: 60,
        help: "How long each quote rests before it is replaced at the current price.",
      },
    ],
  },
  BRACKET: {
    strategy: "BRACKET",
    title: "Bracket",
    family: "multi-leg",
    summary:
      "Works an entry, then protects every share filled with a take-profit limit and a stop-loss, both priced off the average entry. A fill on one exit reduces the other.",
    params: [
      {
        key: "takeProfitBps",
        kind: "number",
        label: "Take profit",
        unit: "bps",
        default: 100,
        min: 1,
        max: 5_000,
        help: "Distance beyond the average entry price at which the take-profit sells (or buys back).",
      },
      {
        key: "stopLossBps",
        kind: "number",
        label: "Stop loss",
        unit: "bps",
        default: 50,
        min: 1,
        max: 5_000,
        help: "Adverse move from the average entry price that sends the stop-loss at the market.",
      },
    ],
  },
  OCO: {
    strategy: "OCO",
    title: "One-cancels-other",
    family: "multi-leg",
    summary:
      "Two alternatives on the same side: a limit at the order's limit price, and a second stop or limit. The first to fill works the rest; the other is cancelled.",
    params: [
      {
        key: "secondType",
        kind: "choice",
        label: "Second leg",
        default: "STOP",
        choices: [
          { value: "STOP", label: "Stop" },
          { value: "LIMIT", label: "Limit" },
        ],
        help: "Order type of the second leg: a stop sends at the market once triggered. The first leg is always a limit at the order's limit price.",
      },
      {
        key: "secondPrice",
        kind: "number",
        label: "Second price",
        default: 0,
        min: 0.0001,
        max: 1_000_000,
        step: 0.01,
        help: "Stop or limit price of the second leg.",
      },
    ],
    needsLimitPrice: true,
  },
  PAIRS: {
    strategy: "PAIRS",
    title: "Pairs",
    family: "multi-leg",
    summary:
      "Trades the order's symbol and the opposite side of a second symbol in a hedge ratio, working both legs together so neither gets ahead of the other by more than the imbalance allowed.",
    params: [
      {
        key: "pairSymbol",
        kind: "symbol",
        label: "Second symbol",
        default: "",
        help: "Traded on the opposite side to the order, for example sell MSFT against a buy of AAPL.",
      },
      {
        key: "hedgeRatio",
        kind: "number",
        label: "Hedge ratio",
        default: 1,
        min: 0.01,
        max: 100,
        step: 0.01,
        help: "Shares of the second symbol per share of the order's symbol.",
      },
      {
        key: "maxImbalancePct",
        kind: "number",
        label: "Max imbalance",
        unit: "%",
        default: 10,
        min: 1,
        max: 50,
        help: "How far one leg's completion may run ahead of the other's.",
      },
    ],
  },
  BASKET: {
    strategy: "BASKET",
    title: "Basket",
    family: "multi-leg",
    summary:
      "Executes the order and a list of further legs as one program, under a shared participation cap, keeping every leg's completion within a tolerance of the slowest.",
    params: [
      {
        key: "legs",
        kind: "legs",
        label: "Other legs",
        default: "",
        placeholder: "MSFT:BUY:200, GOOGL:SELL:50",
        help: "Further legs as SYMBOL:SIDE:QUANTITY, separated by commas; up to 10. The order itself is the first leg.",
      },
      {
        key: "maxParticipationPct",
        kind: "number",
        label: "Max participation",
        unit: "%",
        default: 10,
        min: 1,
        max: 50,
        help: "Largest share of a symbol's visible depth any one child may take.",
      },
      {
        key: "balanceTolPct",
        kind: "number",
        label: "Balance tolerance",
        unit: "%",
        default: 10,
        min: 1,
        max: 50,
        help: "How far any leg's completion may run ahead of the slowest leg's.",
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

const isBlank = (raw: unknown): boolean => raw === undefined || raw === null || raw === "";

function checkChoice(spec: ChoiceParamSpec, raw: unknown): ParamResult {
  if (isBlank(raw)) return { key: spec.key, value: spec.default };
  const value = String(raw);
  return spec.choices.some((c) => c.value === value)
    ? { key: spec.key, value }
    : { key: spec.key, error: `${spec.label}: choose one of the listed options` };
}

function checkNumber(spec: NumberParamSpec, raw: unknown): ParamResult {
  if (isBlank(raw)) {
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

function checkSymbol(spec: SymbolParamSpec, raw: unknown): ParamResult {
  if (isBlank(raw)) return { key: spec.key, error: `${spec.label}: required` };
  const value = String(raw).trim().toUpperCase();
  return SYMBOL_PATTERN.test(value)
    ? { key: spec.key, value }
    : { key: spec.key, error: `${spec.label}: not a symbol` };
}

function checkLegs(spec: LegsParamSpec, raw: unknown): ParamResult {
  if (isBlank(raw)) return { key: spec.key, error: `${spec.label}: required` };
  const value = String(raw).trim();
  const parsed = parseLegs(value);
  return parsed.ok
    ? { key: spec.key, value }
    : { key: spec.key, error: `${spec.label}: ${parsed.error}` };
}

type Checker<K extends ParamSpec["kind"]> = (
  spec: Extract<ParamSpec, { kind: K }>,
  raw: unknown
) => ParamResult;

const CHECKERS: { readonly [K in ParamSpec["kind"]]: Checker<K> } = {
  choice: checkChoice,
  number: checkNumber,
  symbol: checkSymbol,
  legs: checkLegs,
};

const checkParam = (spec: ParamSpec, raw: unknown): ParamResult =>
  (CHECKERS[spec.kind] as Checker<ParamSpec["kind"]>)(spec as never, raw);

/** True for strategies whose children trade both sides (ADR 0020). */
export const isTwoSidedStrategy = (strategy: string): boolean =>
  isPluginStrategy(strategy) && PLUGIN_ALGO_CATALOGUE[strategy].twoSided === true;

/**
 * False for strategies whose parent is not complete once its quantity has traded: market
 * making (the quantity is an inventory limit) and multi-leg orders (a bracket trades its entry
 * and then its exits). The host ends those itself (ADR 0020, ADR 0021).
 */
export const completesByQuantity = (strategy: string): boolean =>
  !isPluginStrategy(strategy) ||
  (PLUGIN_ALGO_CATALOGUE[strategy].twoSided !== true &&
    PLUGIN_ALGO_CATALOGUE[strategy].family !== "multi-leg");

/** True for strategies that cannot work without the order's limit price. */
export const needsLimitPrice = (strategy: string): boolean =>
  isPluginStrategy(strategy) && PLUGIN_ALGO_CATALOGUE[strategy].needsLimitPrice === true;
