/**
 * Interest rate options priced with Black-76 off the Nelson-Siegel curve.
 *
 * Swaptions: Black on the forward swap rate, scaled by the fixed-leg annuity (semi-annual).
 * Caps and floors: a strip of quarterly caplets on forward rates; the first period is
 * already fixed, so the strip starts with the 3m reset.
 * Bond options: Black on the forward price of a semi-annual coupon bond that starts at expiry.
 */

import { normCdf, normPdf } from "./black-scholes.ts";
import type {
  CapletRow,
  RateOptionGreeks,
  RateOptionRequest,
  RateOptionResponse,
  RateOptionSide,
  YieldCurvePoint,
} from "./types.ts";
import { computeYieldCurve, rateAt } from "./yield-curve.ts";

const DEFAULT_NOTIONAL = 10_000_000;
const DEFAULT_COUPON = 0.045;
const SWAP_FIXED_STEP = 0.5;
const CAPLET_STEP = 0.25;
const BOND_COUPON_STEP = 0.5;
const ONE_BP = 0.0001;
const MAX_YEARS = 30;

type Curve = YieldCurvePoint[];

const discount = (curve: Curve, t: number): number => Math.exp(-rateAt(curve, t) * t);

const bumped = (curve: Curve, by: number): Curve =>
  curve.map((p) => ({ ...p, spotRate: p.spotRate + by }));

/** Times from `start` to `start + length` in steps of `step`, excluding `start`. */
const schedule = (start: number, length: number, step: number): number[] =>
  Array.from({ length: Math.round(length / step) }, (_, i) => start + (i + 1) * step);

/** One Black-76 option on forward F, scaled by `scale` (annuity × notional, in PV terms). */
interface BlackLeg {
  forward: number;
  strike: number;
  vol: number;
  expiry: number;
  omega: 1 | -1; // +1 call on the forward, -1 put
  scale: number;
}

interface LegValue {
  price: number;
  delta: number; // per unit of forward
  gamma: number; // per unit of forward, squared
  vega: number; // per unit of vol
  theta: number; // per year
}

function black({ forward: F, strike: K, vol, expiry: T, omega, scale }: BlackLeg): LegValue {
  if (T <= 0 || vol <= 0) {
    const intrinsic = Math.max(0, omega * (F - K));
    return {
      price: scale * intrinsic,
      delta: intrinsic > 0 ? scale * omega : 0,
      gamma: 0,
      vega: 0,
      theta: 0,
    };
  }
  const sd = vol * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sd * sd) / sd;
  const d2 = d1 - sd;
  const pdf = normPdf(d1);
  return {
    price: scale * omega * (F * normCdf(omega * d1) - K * normCdf(omega * d2)),
    delta: scale * omega * normCdf(omega * d1),
    gamma: (scale * pdf) / (F * sd),
    vega: scale * F * pdf * Math.sqrt(T),
    theta: (-scale * F * pdf * vol) / (2 * Math.sqrt(T)),
  };
}

interface Priced {
  forward: number;
  annuity: number;
  legs: BlackLeg[];
  caplets?: CapletRow[];
}

function swaptionLegs(req: Required<PricingInputs>, curve: Curve): Priced {
  const { expiryYears: T, tenorYears, strike, vol, notional, side } = req;
  const pays = schedule(T, tenorYears, SWAP_FIXED_STEP);
  const annuity = pays.reduce((sum, t) => sum + SWAP_FIXED_STEP * discount(curve, t), 0);
  const forward = (discount(curve, T) - discount(curve, T + tenorYears)) / annuity;
  const omega = side === "receiver" ? -1 : 1;
  return {
    forward,
    annuity,
    legs: [{ forward, strike, vol, expiry: T, omega, scale: notional * annuity }],
  };
}

function capLegs(req: Required<PricingInputs>, curve: Curve, omega: 1 | -1): Priced {
  const { tenorYears, strike, vol, notional } = req;
  const resets = schedule(0, tenorYears, CAPLET_STEP).slice(0, -1);
  const rows = resets.map((reset) => {
    const pay = reset + CAPLET_STEP;
    const dfPay = discount(curve, pay);
    const forward = (discount(curve, reset) / dfPay - 1) / CAPLET_STEP;
    const leg: BlackLeg = {
      forward,
      strike,
      vol,
      expiry: reset,
      omega,
      scale: notional * CAPLET_STEP * dfPay,
    };
    return { leg, row: { resetYears: reset, payYears: pay, forward, price: black(leg).price } };
  });
  const annuity = rows.reduce((sum, r) => sum + r.leg.scale / notional, 0);
  const firstReset = resets[0] ?? 0;
  const last = (resets.at(-1) ?? 0) + CAPLET_STEP;
  return {
    forward: (discount(curve, firstReset) - discount(curve, last)) / annuity,
    annuity,
    legs: rows.map((r) => r.leg),
    caplets: rows.map((r) => r.row),
  };
}

function bondOptionLegs(req: Required<PricingInputs>, curve: Curve): Priced {
  const { expiryYears: T, tenorYears, strike, vol, notional, couponRate, side } = req;
  const pays = schedule(T, tenorYears, BOND_COUPON_STEP);
  const coupon = couponRate * 100 * BOND_COUPON_STEP;
  const pv = pays.reduce(
    (sum, t, i) => sum + (coupon + (i === pays.length - 1 ? 100 : 0)) * discount(curve, t),
    0
  );
  const dfExpiry = discount(curve, T);
  const forward = pv / dfExpiry;
  const omega = side === "put" ? -1 : 1;
  return {
    forward,
    annuity: dfExpiry,
    legs: [{ forward, strike, vol, expiry: T, omega, scale: (notional / 100) * dfExpiry }],
  };
}

type PricingInputs = Omit<RateOptionRequest, "curve" | "side"> & { side: RateOptionSide };

function priceOn(req: Required<PricingInputs>, curve: Curve): Priced {
  if (req.instrument === "swaption") return swaptionLegs(req, curve);
  if (req.instrument === "cap") return capLegs(req, curve, 1);
  if (req.instrument === "floor") return capLegs(req, curve, -1);
  return bondOptionLegs(req, curve);
}

const total = (legs: BlackLeg[], pick: (v: LegValue) => number): number =>
  legs.reduce((sum, leg) => sum + pick(black(leg)), 0);

const DEFAULT_SIDE: Record<RateOptionRequest["instrument"], RateOptionSide> = {
  swaption: "payer",
  cap: "call",
  floor: "put",
  "bond-option": "call",
};

const ALLOWED_SIDES: Record<RateOptionRequest["instrument"], RateOptionSide[]> = {
  swaption: ["payer", "receiver"],
  cap: ["call"],
  floor: ["put"],
  "bond-option": ["call", "put"],
};

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

type Instrument = RateOptionRequest["instrument"];
type Check = (req: Partial<RateOptionRequest>) => string | null;

const NEEDS_EXPIRY = new Set<Instrument>(["swaption", "bond-option"]);
const MIN_TENOR: Record<Instrument, number> = {
  swaption: SWAP_FIXED_STEP,
  cap: 2 * CAPLET_STEP,
  floor: 2 * CAPLET_STEP,
  "bond-option": SWAP_FIXED_STEP,
};

/** Checks run in order and stop at the first problem, so later ones can rely on a valid instrument. */
const CHECKS: Check[] = [
  (r) =>
    r.instrument !== undefined && r.instrument in DEFAULT_SIDE
      ? null
      : "instrument must be one of swaption, cap, floor, bond-option",
  (r) => {
    const allowed = ALLOWED_SIDES[r.instrument as Instrument];
    return r.side === undefined || allowed.includes(r.side)
      ? null
      : `side for ${r.instrument} must be one of ${allowed.join(", ")}`;
  },
  (r) =>
    NEEDS_EXPIRY.has(r.instrument as Instrument) && !positive(r.expiryYears)
      ? "expiryYears must be a positive number"
      : null,
  (r) => (positive(r.tenorYears) ? null : "tenorYears must be a positive number"),
  (r) =>
    Math.max(r.expiryYears ?? 0, r.tenorYears ?? 0) > MAX_YEARS
      ? `expiryYears and tenorYears must be at most ${MAX_YEARS}`
      : null,
  (r) => {
    const min = MIN_TENOR[r.instrument as Instrument];
    return (r.tenorYears ?? 0) < min
      ? `tenorYears must be at least ${min} for ${r.instrument}`
      : null;
  },
  (r) => (positive(r.strike) ? null : "strike must be a positive number"),
  (r) => (positive(r.vol) ? null : "vol must be a positive number"),
  (r) => (r.notional === undefined || positive(r.notional) ? null : "notional must be positive"),
  (r) =>
    r.couponRate === undefined || (Number.isFinite(r.couponRate) && r.couponRate >= 0)
      ? null
      : "couponRate must be zero or more",
];

/** A message describing what is wrong with the request, or null if it can be priced. */
export function validateRateOptionRequest(req: Partial<RateOptionRequest>): string | null {
  return CHECKS.reduce<string | null>((problem, check) => problem ?? check(req), null);
}

/** How a premium and the delta/gamma move are quoted for each kind of instrument. */
interface Quoting {
  move: number; // the forward move delta and gamma are quoted for
  unit: RateOptionResponse["premiumUnit"];
  perNotional: number; // premium = price / notional * perNotional
}

const RATE_QUOTING: Quoting = { move: ONE_BP, unit: "bp", perNotional: 1 / ONE_BP };
const QUOTING: Record<Instrument, Quoting> = {
  swaption: RATE_QUOTING,
  cap: RATE_QUOTING,
  floor: RATE_QUOTING,
  "bond-option": { move: 1, unit: "per100", perNotional: 100 },
};

const STARTS_TODAY = new Set<Instrument>(["cap", "floor"]);

const orDefault = <T>(value: T | undefined, fallback: T): T => value ?? fallback;

const expiryFor = (req: RateOptionRequest): number =>
  STARTS_TODAY.has(req.instrument) ? 0 : orDefault(req.expiryYears, 0);

function inputsFor(req: RateOptionRequest): Required<PricingInputs> {
  return {
    instrument: req.instrument,
    side: orDefault(req.side, DEFAULT_SIDE[req.instrument]),
    expiryYears: expiryFor(req),
    tenorYears: req.tenorYears,
    strike: req.strike,
    vol: req.vol,
    notional: orDefault(req.notional, DEFAULT_NOTIONAL),
    couponRate: orDefault(req.couponRate, DEFAULT_COUPON),
  };
}

function greeksFor(legs: BlackLeg[], move: number, dv01: number): RateOptionGreeks {
  return {
    delta: total(legs, (v) => v.delta) * move,
    gamma: total(legs, (v) => v.gamma) * move * move,
    vega: total(legs, (v) => v.vega) * 0.01,
    theta: total(legs, (v) => v.theta) / 365,
    dv01,
  };
}

/** Price a validated request (see validateRateOptionRequest). */
export function priceRateOption(req: RateOptionRequest): RateOptionResponse {
  const inputs = inputsFor(req);
  const quoting = QUOTING[inputs.instrument];
  const curve = computeYieldCurve(req.curve);
  const base = priceOn(inputs, curve);
  const price = total(base.legs, (v) => v.price);
  const up = total(priceOn(inputs, bumped(curve, ONE_BP)).legs, (v) => v.price);
  return {
    instrument: inputs.instrument,
    side: inputs.side,
    expiryYears: inputs.expiryYears,
    tenorYears: inputs.tenorYears,
    strike: inputs.strike,
    vol: inputs.vol,
    notional: inputs.notional,
    forward: base.forward,
    annuity: base.annuity,
    price,
    premium: (price / inputs.notional) * quoting.perNotional,
    premiumUnit: quoting.unit,
    greeks: greeksFor(base.legs, quoting.move, up - price),
    caplets: base.caplets,
    computedAt: Date.now(),
  };
}

/**
 * Value at expiry of a validated request if its forward (every caplet forward, for caps and
 * floors) has moved by each of `moves`, with discounting held at today's curve.
 */
export function expiryValues(req: RateOptionRequest, moves: number[]): number[] {
  const { legs } = priceOn(inputsFor(req), computeYieldCurve(req.curve));
  return moves.map((move) =>
    legs.reduce(
      (sum, leg) => sum + leg.scale * Math.max(0, leg.omega * (leg.forward + move - leg.strike)),
      0
    )
  );
}
