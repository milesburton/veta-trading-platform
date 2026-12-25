/**
 * Interest rate options priced with Black-76 off the Nelson-Siegel curve.
 *
 * Swaptions: Black on the forward swap rate, scaled by the fixed-leg annuity (semi-annual).
 * Caps and floors: a strip of quarterly caplets on forward rates; the first period is
 * already fixed, so the strip starts with the 3m reset.
 * Bond options: Black on the forward price of a semi-annual coupon bond that starts at expiry.
 */

import { type BermudanSpec, exerciseSchedule, MEAN_REVERSION, priceBermudan } from "./bermudan.ts";
import { normCdf, normPdf } from "./black-scholes.ts";
import { type SabrParams, smileNormalVol, smileVol } from "./sabr.ts";
import type {
  CapletRow,
  RateOptionExercise,
  RateOptionGreeks,
  RateOptionRequest,
  RateOptionResponse,
  RateOptionSide,
  RateOptionSmile,
  RateOptionVolType,
  SmilePoint,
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

/**
 * One option on forward F, scaled by `scale` (annuity × notional, in PV terms): Black-76 on a
 * lognormal vol, or Bachelier on a normal vol (absolute, in the forward's own units).
 */
interface BlackLeg {
  forward: number;
  strike: number;
  vol: number;
  normal: boolean;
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

function intrinsicValue({ forward: F, strike: K, omega, scale }: BlackLeg): LegValue {
  const intrinsic = Math.max(0, omega * (F - K));
  return {
    price: scale * intrinsic,
    delta: intrinsic > 0 ? scale * omega : 0,
    gamma: 0,
    vega: 0,
    theta: 0,
  };
}

function bachelier({ forward: F, strike: K, vol, expiry: T, omega, scale }: BlackLeg): LegValue {
  const sd = vol * Math.sqrt(T);
  const d = (F - K) / sd;
  const pdf = normPdf(d);
  return {
    price: scale * (omega * (F - K) * normCdf(omega * d) + sd * pdf),
    delta: scale * omega * normCdf(omega * d),
    gamma: (scale * pdf) / sd,
    vega: scale * Math.sqrt(T) * pdf,
    theta: (-scale * vol * pdf) / (2 * Math.sqrt(T)),
  };
}

function black(leg: BlackLeg): LegValue {
  if (leg.expiry <= 0 || leg.vol <= 0) return intrinsicValue(leg);
  return leg.normal ? bachelier(leg) : lognormal(leg);
}

function lognormal({ forward: F, strike: K, vol, expiry: T, omega, scale }: BlackLeg): LegValue {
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

/** The Black vol for one option: flat, or read off the SABR smile fitted to the ATM vol. */
function volAt(req: Inputs, forward: number, strike: number, expiry: number): number {
  if (!req.smile || expiry <= 0) return req.vol;
  const fit = req.volType === "normal" ? smileNormalVol : smileVol;
  return fit(forward, strike, expiry, req.vol, req.smile);
}

function swaptionLegs(req: Inputs, curve: Curve): Priced {
  const { expiryYears: T, tenorYears, strike, notional, side } = req;
  const pays = schedule(T, tenorYears, SWAP_FIXED_STEP);
  const annuity = pays.reduce((sum, t) => sum + SWAP_FIXED_STEP * discount(curve, t), 0);
  const forward = (discount(curve, T) - discount(curve, T + tenorYears)) / annuity;
  const omega = side === "receiver" ? -1 : 1;
  return {
    forward,
    annuity,
    legs: [
      {
        forward,
        strike,
        vol: volAt(req, forward, strike, T),
        normal: req.volType === "normal",
        expiry: T,
        omega,
        scale: notional * annuity,
      },
    ],
  };
}

function capLegs(req: Inputs, curve: Curve, omega: 1 | -1): Priced {
  const { tenorYears, strike, notional } = req;
  const resets = schedule(0, tenorYears, CAPLET_STEP).slice(0, -1);
  const rows = resets.map((reset) => {
    const pay = reset + CAPLET_STEP;
    const dfPay = discount(curve, pay);
    const forward = (discount(curve, reset) / dfPay - 1) / CAPLET_STEP;
    const leg: BlackLeg = {
      forward,
      strike,
      vol: volAt(req, forward, strike, reset),
      normal: req.volType === "normal",
      expiry: reset,
      omega,
      scale: notional * CAPLET_STEP * dfPay,
    };
    const row = {
      resetYears: reset,
      payYears: pay,
      forward,
      vol: leg.vol,
      price: black(leg).price,
    };
    return { leg, row };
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

function bondOptionLegs(req: Inputs, curve: Curve): Priced {
  const { expiryYears: T, tenorYears, strike, notional, couponRate, side } = req;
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
    legs: [
      {
        forward,
        strike,
        vol: volAt(req, forward, strike, T),
        normal: req.volType === "normal",
        expiry: T,
        omega,
        scale: (notional / 100) * dfExpiry,
      },
    ],
  };
}

type Inputs = Required<Omit<RateOptionRequest, "curve" | "side" | "smile">> & {
  side: RateOptionSide;
  smile: SabrParams | null;
};

function priceOn(req: Inputs, curve: Curve): Priced {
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

const VOL_TYPES: RateOptionVolType[] = ["lognormal", "normal"];
const EXERCISES: RateOptionExercise[] = ["european", "bermudan"];
const EXERCISE_FREQUENCIES = [0.5, 1];

const EXERCISE_CHECKS: Check[] = [
  (r) =>
    r.exercise === undefined || EXERCISES.includes(r.exercise)
      ? null
      : "exercise must be european or bermudan",
  (r) =>
    r.exercise === "bermudan" && r.instrument !== "swaption"
      ? "bermudan exercise is for swaptions only"
      : null,
  (r) =>
    r.exerciseEveryYears === undefined || EXERCISE_FREQUENCIES.includes(r.exerciseEveryYears)
      ? null
      : "exerciseEveryYears must be 0.5 or 1",
];

/** Problems with the exercise style; none for a European. */
const exerciseProblem = (r: Partial<RateOptionRequest>): string | null =>
  EXERCISE_CHECKS.reduce<string | null>((p, check) => p ?? check(r), null);

const within = (n: unknown, lo: number, hi: number): boolean =>
  typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;

const SMILE_CHECKS: ((s: Partial<RateOptionSmile>) => string | null)[] = [
  (s) => (s.beta === undefined || within(s.beta, 0, 1) ? null : "smile.beta must be 0 to 1"),
  (s) => (within(s.rho, -0.999, 0.999) ? null : "smile.rho must be between -1 and 1"),
  (s) => (within(s.nu, 0, 5) ? null : "smile.nu must be 0 to 5"),
];

/** Problems with an optional SABR smile; none when it is left out. */
function smileProblem(smile: Partial<RateOptionSmile> | undefined): string | null {
  if (smile === undefined) return null;
  return SMILE_CHECKS.reduce<string | null>((p, check) => p ?? check(smile ?? {}), null);
}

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
  (r) => smileProblem(r.smile),
  (r) =>
    r.volType === undefined || VOL_TYPES.includes(r.volType)
      ? null
      : "volType must be lognormal or normal",
  exerciseProblem,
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

const DEFAULT_BETA: Record<Instrument, number> = {
  swaption: 0.5,
  cap: 0.5,
  floor: 0.5,
  "bond-option": 1,
};

const smileFor = (req: RateOptionRequest): SabrParams | null =>
  req.smile
    ? { ...req.smile, beta: orDefault(req.smile.beta, DEFAULT_BETA[req.instrument]) }
    : null;

function inputsFor(req: RateOptionRequest): Inputs {
  return {
    instrument: req.instrument,
    side: orDefault(req.side, DEFAULT_SIDE[req.instrument]),
    expiryYears: expiryFor(req),
    tenorYears: req.tenorYears,
    strike: req.strike,
    vol: req.vol,
    notional: orDefault(req.notional, DEFAULT_NOTIONAL),
    couponRate: orDefault(req.couponRate, DEFAULT_COUPON),
    smile: smileFor(req),
    volType: orDefault(req.volType, "lognormal"),
    exercise: orDefault(req.exercise, "european"),
    exerciseEveryYears: orDefault(req.exerciseEveryYears, 1),
  };
}

function greeksFor(legs: BlackLeg[], move: number, dv01: number, vega: number): RateOptionGreeks {
  return {
    delta: total(legs, (v) => v.delta) * move,
    gamma: total(legs, (v) => v.gamma) * move * move,
    vega,
    theta: total(legs, (v) => v.theta) / 365,
    dv01,
  };
}

/** The vol move vega is quoted for: 1 vol point, 1bp of normal vol, or 0.1 of a price point. */
function vegaStep(inputs: Inputs): { step: number; unit: RateOptionResponse["vegaUnit"] } {
  if (inputs.volType === "lognormal") return { step: 0.01, unit: "vol-point" };
  if (inputs.instrument === "bond-option") return { step: 0.1, unit: "tenth-point" };
  return { step: ONE_BP, unit: "bp" };
}

/** Search range for an implied vol in each convention, rates and bond prices alike. */
const IMPLIED_RANGE = { lognormal: [1e-6, 5], normalRate: [1e-9, 0.2], normalPrice: [1e-6, 100] };

function impliedRange(normal: boolean, bond: boolean): number[] {
  if (!normal) return IMPLIED_RANGE.lognormal;
  return bond ? IMPLIED_RANGE.normalPrice : IMPLIED_RANGE.normalRate;
}

/** The vol in `leg`'s convention at which it is worth `target`, by bisection over [lo, hi]. */
function impliedVol(leg: BlackLeg, target: number, [lo, hi]: [number, number]): number {
  const [a, b] = Array.from({ length: 100 }).reduce<[number, number]>(
    ([low, high]) => {
      const mid = (low + high) / 2;
      return black({ ...leg, vol: mid }).price < target ? [mid, high] : [low, mid];
    },
    [lo, hi]
  );
  return (a + b) / 2;
}

const hasTimeValue = (leg: BlackLeg): boolean =>
  leg.expiry > 0 && black(leg).price > intrinsicValue(leg).price + 1e-9 * leg.scale;

/**
 * The vol in the other convention that gives the same price. Only for single options (not cap
 * strips) with some time value.
 */
function equivalentVol(inputs: Inputs, legs: BlackLeg[]): number | undefined {
  const leg = legs.length === 1 ? legs[0] : undefined;
  if (!leg || !hasTimeValue(leg)) return undefined;
  const other = { ...leg, normal: !leg.normal };
  const range = impliedRange(other.normal, inputs.instrument === "bond-option");
  return impliedVol(other, black(leg).price, range as [number, number]);
}
const SMILE_POINTS = 21;
/** How far either side of the forward the smile curve reaches, as a fraction of it. */
const SMILE_REACH: Record<Instrument, number> = {
  swaption: 0.5,
  cap: 0.5,
  floor: 0.5,
  "bond-option": 0.1,
};

/** The vol at the strike: the one leg's, or the PV-weighted mean across caplets. */
function strikeVol(legs: BlackLeg[]): number {
  const priced = legs.map((leg) => ({ vol: leg.vol, pv: Math.abs(black(leg).price) }));
  const weight = priced.reduce((sum, p) => sum + p.pv, 0);
  if (weight === 0) return legs[0]?.vol ?? 0;
  return priced.reduce((sum, p) => sum + p.vol * p.pv, 0) / weight;
}

/**
 * Vol against strike at the option's forward and expiry. Caps and floors use the cap forward
 * and the middle caplet's reset.
 */
function smileCurve(inputs: Inputs, base: Priced): SmilePoint[] {
  const expiry = base.legs[Math.floor(base.legs.length / 2)]?.expiry ?? inputs.expiryYears;
  const reach = SMILE_REACH[inputs.instrument];
  return Array.from({ length: SMILE_POINTS }, (_, i) => {
    const strike = base.forward * (1 - reach + (2 * reach * i) / (SMILE_POINTS - 1));
    return { strike, vol: volAt(inputs, base.forward, strike, expiry) };
  });
}

/** Price a validated request (see validateRateOptionRequest). */
export function priceRateOption(req: RateOptionRequest): RateOptionResponse {
  return req.exercise === "bermudan" ? priceBermudanSwaption(req) : priceEuropean(req);
}

function priceEuropean(req: RateOptionRequest): RateOptionResponse {
  const inputs = inputsFor(req);
  const quoting = QUOTING[inputs.instrument];
  const curve = computeYieldCurve(req.curve);
  const base = priceOn(inputs, curve);
  const price = total(base.legs, (v) => v.price);
  const up = total(priceOn(inputs, bumped(curve, ONE_BP)).legs, (v) => v.price);
  const priceAtVol = (vol: number) =>
    total(priceOn({ ...inputs, vol }, curve).legs, (v) => v.price);
  const { step, unit } = vegaStep(inputs);
  const vega = inputs.smile
    ? priceAtVol(inputs.vol + step / 2) - priceAtVol(inputs.vol - step / 2)
    : total(base.legs, (v) => v.vega) * step;
  const equivalent = equivalentVol(inputs, base.legs);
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
    volType: inputs.volType,
    vegaUnit: unit,
    strikeVol: strikeVol(base.legs),
    ...(equivalent === undefined ? {} : { equivalentVol: equivalent }),
    ...(inputs.smile ? { smile: inputs.smile, smileCurve: smileCurve(inputs, base) } : {}),
    greeks: greeksFor(base.legs, quoting.move, up - price, vega),
    caplets: base.caplets,
    exercise: "european",
    computedAt: Date.now(),
  };
}

const DAY = 1 / 365;

const bermudanSpec = (inputs: Inputs): BermudanSpec => ({
  dates: exerciseSchedule(inputs.expiryYears, inputs.tenorYears, inputs.exerciseEveryYears),
  maturity: inputs.expiryYears + inputs.tenorYears,
  fixedStep: SWAP_FIXED_STEP,
  strike: inputs.strike,
  omega: inputs.side === "receiver" ? -1 : 1,
  notional: inputs.notional,
});

/** The Bermudan on `curve`, calibrated to the first-date European at the inputs' vol. */
function bermudanOn(inputs: Inputs, curve: Curve) {
  const base = swaptionLegs(inputs, curve);
  const european = total(base.legs, (v) => v.price);
  return {
    base,
    european,
    ...priceBermudan(bermudanSpec(inputs), (t) => discount(curve, t), european),
  };
}

const bermudanPrice = (inputs: Inputs, curve: Curve): number => bermudanOn(inputs, curve).price;

/**
 * Greeks by revaluation: delta is the curve DV01 (there is no single forward), gamma its change
 * for a further 1bp, theta one day of every date coming closer.
 */
function bermudanGreeks(inputs: Inputs, curve: Curve, price: number): RateOptionGreeks {
  const up = bermudanPrice(inputs, bumped(curve, ONE_BP));
  const down = bermudanPrice(inputs, bumped(curve, -ONE_BP));
  const { step } = vegaStep(inputs);
  const atVol = (vol: number) => bermudanPrice({ ...inputs, vol }, curve);
  const tomorrow = { ...inputs, expiryYears: Math.max(0, inputs.expiryYears - DAY) };
  return {
    delta: up - price,
    gamma: up + down - 2 * price,
    vega: atVol(inputs.vol + step / 2) - atVol(inputs.vol - step / 2),
    theta: bermudanPrice(tomorrow, curve) - price,
    dv01: up - price,
  };
}

function priceBermudanSwaption(req: RateOptionRequest): RateOptionResponse {
  const inputs = inputsFor(req);
  const curve = computeYieldCurve(req.curve);
  const { base, european, price, sigma } = bermudanOn(inputs, curve);
  const spec = bermudanSpec(inputs);
  const { unit } = vegaStep(inputs);
  return {
    instrument: "swaption",
    side: inputs.side,
    expiryYears: inputs.expiryYears,
    tenorYears: inputs.tenorYears,
    strike: inputs.strike,
    vol: inputs.vol,
    notional: inputs.notional,
    forward: base.forward,
    annuity: base.annuity,
    price,
    premium: (price / inputs.notional) * RATE_QUOTING.perNotional,
    premiumUnit: "bp",
    volType: inputs.volType,
    vegaUnit: unit,
    strikeVol: strikeVol(base.legs),
    ...(inputs.smile ? { smile: inputs.smile, smileCurve: smileCurve(inputs, base) } : {}),
    greeks: bermudanGreeks(inputs, curve, price),
    exercise: "bermudan",
    bermudan: {
      exerciseDates: spec.dates,
      everyYears: inputs.exerciseEveryYears,
      europeanPrice: european,
      switchPremium: price - european,
      hwSigma: sigma,
      meanReversion: MEAN_REVERSION,
    },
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
