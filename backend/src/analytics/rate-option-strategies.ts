/**
 * Rate option strategies: named multi-leg structures (straddles, spreads, collars, butterflies
 * and so on) or custom legs, all of one family, priced leg by leg with Black-76 and summed.
 * The expiry profile moves every forward by the same amount and holds discounting at today's curve.
 */

import { expiryValues, priceRateOption, validateRateOptionRequest } from "./rate-options.ts";
import type {
  PayoffPoint,
  RateOptionFamily,
  RateOptionGreeks,
  RateOptionInstrument,
  RateOptionRequest,
  RateOptionSide,
  RateOptionStrategyId,
  RateOptionStrategyRequest,
  RateOptionStrategyResponse,
  StrategyLegInput,
  StrategyLegKind,
  StrategyLegResult,
} from "./types.ts";

interface TemplateLeg {
  kind: StrategyLegKind;
  offset: number; // strike = centre + offset × width
  quantity: number;
}

interface Template {
  label: Record<RateOptionFamily, string>;
  legs: TemplateLeg[];
}

const same = (label: string): Record<RateOptionFamily, string> => ({
  swaption: label,
  capfloor: label,
  bond: label,
});

const up = (offset: number, quantity: number): TemplateLeg => ({ kind: "up", offset, quantity });
const down = (offset: number, quantity: number): TemplateLeg => ({
  kind: "down",
  offset,
  quantity,
});

export const STRATEGY_TEMPLATES: Record<Exclude<RateOptionStrategyId, "custom">, Template> = {
  straddle: { label: same("Straddle"), legs: [up(0, 1), down(0, 1)] },
  strangle: { label: same("Strangle"), legs: [down(-1, 1), up(1, 1)] },
  "bull-spread": {
    label: { swaption: "Payer spread", capfloor: "Cap spread", bond: "Bull call spread" },
    legs: [up(0, 1), up(1, -1)],
  },
  "bear-spread": {
    label: { swaption: "Receiver spread", capfloor: "Floor spread", bond: "Bear put spread" },
    legs: [down(0, 1), down(-1, -1)],
  },
  "risk-reversal": {
    label: {
      swaption: "Risk reversal (long payer)",
      capfloor: "Collar (long cap, short floor)",
      bond: "Risk reversal (long call)",
    },
    legs: [down(-1, -1), up(1, 1)],
  },
  collar: {
    label: {
      swaption: "Risk reversal (long receiver)",
      capfloor: "Reverse collar (long floor, short cap)",
      bond: "Collar (long put, short call)",
    },
    legs: [down(-1, 1), up(1, -1)],
  },
  butterfly: { label: same("Butterfly"), legs: [up(-1, 1), up(0, -2), up(1, 1)] },
  condor: { label: same("Condor"), legs: [up(-1.5, 1), up(-0.5, -1), up(0.5, -1), up(1.5, 1)] },
  "ratio-spread": { label: same("Ratio spread (1×2)"), legs: [up(0, 1), up(1, -2)] },
};

const OPTION: Record<
  RateOptionFamily,
  Record<StrategyLegKind, { instrument: RateOptionInstrument; side: RateOptionSide }>
> = {
  swaption: {
    up: { instrument: "swaption", side: "payer" },
    down: { instrument: "swaption", side: "receiver" },
  },
  capfloor: { up: { instrument: "cap", side: "call" }, down: { instrument: "floor", side: "put" } },
  bond: {
    up: { instrument: "bond-option", side: "call" },
    down: { instrument: "bond-option", side: "put" },
  },
};

const DEFAULT_WIDTH: Record<RateOptionFamily, number> = {
  swaption: 0.005,
  capfloor: 0.005,
  bond: 2,
};
const HALF_RANGE: Record<RateOptionFamily, number> = { swaption: 0.02, capfloor: 0.02, bond: 10 };
const GRID_POINTS = 81;
const MAX_LEGS = 8;
const MAX_QUANTITY = 100;

const FAMILIES = Object.keys(OPTION) as RateOptionFamily[];
const STRATEGIES = [...Object.keys(STRATEGY_TEMPLATES), "custom"];

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** The legs a request stands for: the template expanded around the centre strike, or its own. */
export function strategyLegs(req: RateOptionStrategyRequest): StrategyLegInput[] {
  if (req.strategy === "custom") return req.legs ?? [];
  const width = req.width ?? DEFAULT_WIDTH[req.family];
  return STRATEGY_TEMPLATES[req.strategy].legs.map((leg) => ({
    kind: leg.kind,
    strike: req.strike + leg.offset * width,
    quantity: leg.quantity,
  }));
}

function legRequest(req: RateOptionStrategyRequest, leg: StrategyLegInput): RateOptionRequest {
  return {
    ...OPTION[req.family][leg.kind],
    expiryYears: req.expiryYears,
    tenorYears: req.tenorYears,
    strike: leg.strike,
    vol: leg.vol ?? req.vol,
    notional: req.notional,
    couponRate: req.couponRate,
    smile: req.smile,
    volType: req.volType,
    curve: req.curve,
  };
}

const KINDS: unknown[] = ["up", "down"];
const sizeable = (q: unknown): boolean =>
  typeof q === "number" && Number.isFinite(q) && q !== 0 && Math.abs(q) <= MAX_QUANTITY;

type LegCheck = (leg: Partial<StrategyLegInput>) => string | null;

const LEG_CHECKS: LegCheck[] = [
  (leg) => (KINDS.includes(leg.kind) ? null : "kind must be up or down"),
  (leg) =>
    sizeable(leg.quantity)
      ? null
      : `quantity must be non-zero and at most ${MAX_QUANTITY} either way`,
  (leg) => (leg.vol === undefined || positive(leg.vol) ? null : "vol must be a positive number"),
];

const legProblem = (leg: Partial<StrategyLegInput> | null): string | null =>
  LEG_CHECKS.reduce<string | null>((problem, check) => problem ?? check(leg ?? {}), null);

const customLegs = (r: Partial<RateOptionStrategyRequest>): StrategyLegInput[] =>
  r.strategy === "custom" ? (r.legs ?? []) : [];

const legCountOk = (n: number): boolean => n >= 1 && n <= MAX_LEGS;

type Check = (req: Partial<RateOptionStrategyRequest>) => string | null;

/** Checks run in order and stop at the first problem. */
const CHECKS: Check[] = [
  (r) =>
    FAMILIES.includes(r.family as RateOptionFamily)
      ? null
      : `family must be one of ${FAMILIES.join(", ")}`,
  (r) =>
    STRATEGIES.includes(r.strategy as string)
      ? null
      : `strategy must be one of ${STRATEGIES.join(", ")}`,
  (r) => (r.width === undefined || positive(r.width) ? null : "width must be a positive number"),
  (r) =>
    r.strategy !== "custom" || legCountOk(customLegs(r).length)
      ? null
      : `custom strategies need 1 to ${MAX_LEGS} legs`,
  (r) => {
    const problems = customLegs(r).map(legProblem);
    const index = problems.findIndex((p) => p !== null);
    return index < 0 ? null : `leg ${index + 1}: ${problems[index]}`;
  },
  (r) => {
    const req = r as RateOptionStrategyRequest;
    const problems = strategyLegs(req).map((leg) =>
      validateRateOptionRequest(legRequest(req, leg))
    );
    const index = problems.findIndex((p) => p !== null);
    return index < 0 ? null : `leg ${index + 1}: ${problems[index]}`;
  },
];

/** A message describing what is wrong with the request, or null if it can be priced. */
export function validateRateOptionStrategyRequest(
  req: Partial<RateOptionStrategyRequest>
): string | null {
  return CHECKS.reduce<string | null>((problem, check) => problem ?? check(req), null);
}

const GREEKS: (keyof RateOptionGreeks)[] = ["delta", "gamma", "vega", "theta", "dv01"];

const scaled = (g: RateOptionGreeks, by: number): RateOptionGreeks =>
  Object.fromEntries(GREEKS.map((k) => [k, g[k] * by])) as unknown as RateOptionGreeks;

const summed = (all: RateOptionGreeks[]): RateOptionGreeks =>
  Object.fromEntries(
    GREEKS.map((k) => [k, all.reduce((sum, g) => sum + g[k], 0)])
  ) as unknown as RateOptionGreeks;

/**
 * Moves from the forward wide enough to show every strike, in GRID_POINTS even steps, plus the
 * strikes themselves so the kinks (and the extremes there) are exact.
 */
function gridMoves(family: RateOptionFamily, forward: number, strikes: number[]): number[] {
  const width = DEFAULT_WIDTH[family];
  const atStrikes = strikes.map((k) => k - forward);
  const half = Math.max(HALF_RANGE[family], ...atStrikes.map((m) => Math.abs(m) + 2 * width));
  const step = (2 * half) / (GRID_POINTS - 1);
  const even = Array.from({ length: GRID_POINTS }, (_, i) => -half + i * step);
  return [...new Set([...even, ...atStrikes])].sort((x, y) => x - y);
}

/** Where the profile crosses zero, by linear interpolation between grid points. */
function zeroCrossings(points: PayoffPoint[]): number[] {
  return points.slice(1).flatMap((b, i) => {
    const a = points[i] as PayoffPoint;
    if (a.pnl === 0) return [a.forward];
    if (a.pnl * b.pnl >= 0) return [];
    return [a.forward + ((b.forward - a.forward) * a.pnl) / (a.pnl - b.pnl)];
  });
}

interface Extremes {
  maxProfit: number | null;
  maxLoss: number | null;
}

/** How much the P&L still grows moving outward at each edge of the grid. */
function edgeSlopes(pnl: number[]): [number, number] {
  const n = pnl.length;
  return [Number(pnl[0]) - Number(pnl[1]), Number(pnl[n - 1]) - Number(pnl[n - 2])];
}

/** Best and worst P&L on the grid; null where the profile is still heading that way at an edge. */
function extremes(points: PayoffPoint[], notional: number): Extremes {
  const pnl = points.map((p) => p.pnl);
  const eps = notional * 1e-9;
  const slopes = edgeSlopes(pnl);
  const opensUp = slopes.some((s) => s > eps);
  const opensDown = slopes.some((s) => s < -eps);
  return {
    maxProfit: opensUp ? null : Math.max(...pnl),
    maxLoss: opensDown ? null : Math.max(0, -Math.min(...pnl)),
  };
}

function priceLeg(req: RateOptionStrategyRequest, leg: StrategyLegInput): StrategyLegResult {
  const option = legRequest(req, leg);
  const r = priceRateOption(option);
  return {
    kind: leg.kind,
    instrument: r.instrument,
    side: r.side,
    strike: r.strike,
    quantity: leg.quantity,
    vol: r.strikeVol,
    premium: r.premium,
    price: r.price,
    pv: leg.quantity * r.price,
    greeks: scaled(r.greeks, leg.quantity),
  };
}

/** Price a validated request (see validateRateOptionStrategyRequest). */
export function priceRateOptionStrategy(
  req: RateOptionStrategyRequest
): RateOptionStrategyResponse {
  const inputs = strategyLegs(req);
  const legs = inputs.map((leg) => priceLeg(req, leg));
  const reference = priceRateOption(legRequest(req, inputs[0] as StrategyLegInput));
  const price = legs.reduce((sum, leg) => sum + leg.pv, 0);
  const moves = gridMoves(
    req.family,
    reference.forward,
    inputs.map((leg) => leg.strike)
  );
  const values = inputs.map((leg) => expiryValues(legRequest(req, leg), moves));
  const payoff = moves.map((move, i) => ({
    forward: reference.forward + move,
    pnl: inputs.reduce((sum, leg, j) => sum + leg.quantity * (values[j]?.[i] ?? 0), 0) - price,
  }));
  return {
    family: req.family,
    strategy: req.strategy,
    label:
      req.strategy === "custom" ? "Custom" : STRATEGY_TEMPLATES[req.strategy].label[req.family],
    forward: reference.forward,
    notional: reference.notional,
    legs,
    price,
    premium: legs.reduce((sum, leg) => sum + leg.quantity * leg.premium, 0),
    premiumUnit: reference.premiumUnit,
    volType: reference.volType,
    vegaUnit: reference.vegaUnit,
    greeks: summed(legs.map((leg) => leg.greeks)),
    payoff,
    ...(reference.smileCurve ? { smileCurve: reference.smileCurve } : {}),
    breakevens: zeroCrossings(payoff),
    ...extremes(payoff, reference.notional),
    computedAt: Date.now(),
  };
}
