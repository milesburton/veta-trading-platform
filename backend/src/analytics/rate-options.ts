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

/** A message describing what is wrong with the request, or null if it can be priced. */
export function validateRateOptionRequest(req: Partial<RateOptionRequest>): string | null {
  const { instrument } = req;
  if (!instrument || !(instrument in DEFAULT_SIDE)) {
    return "instrument must be one of swaption, cap, floor, bond-option";
  }
  if (req.side !== undefined && !ALLOWED_SIDES[instrument].includes(req.side)) {
    return `side for ${instrument} must be one of ${ALLOWED_SIDES[instrument].join(", ")}`;
  }
  const needsExpiry = instrument === "swaption" || instrument === "bond-option";
  if (needsExpiry && !positive(req.expiryYears)) return "expiryYears must be a positive number";
  if (!positive(req.tenorYears)) return "tenorYears must be a positive number";
  if ((req.expiryYears ?? 0) > MAX_YEARS || req.tenorYears > MAX_YEARS) {
    return `expiryYears and tenorYears must be at most ${MAX_YEARS}`;
  }
  const minTenor =
    instrument === "cap" || instrument === "floor" ? 2 * CAPLET_STEP : SWAP_FIXED_STEP;
  if (req.tenorYears < minTenor) return `tenorYears must be at least ${minTenor} for ${instrument}`;
  if (!positive(req.strike)) return "strike must be a positive number";
  if (!positive(req.vol)) return "vol must be a positive number";
  if (req.notional !== undefined && !positive(req.notional)) return "notional must be positive";
  if (req.couponRate !== undefined && !(Number.isFinite(req.couponRate) && req.couponRate >= 0)) {
    return "couponRate must be zero or more";
  }
  return null;
}

/** Price a validated request (see validateRateOptionRequest). */
export function priceRateOption(req: RateOptionRequest): RateOptionResponse {
  const inputs: Required<PricingInputs> = {
    instrument: req.instrument,
    side: req.side ?? DEFAULT_SIDE[req.instrument],
    expiryYears:
      req.instrument === "cap" || req.instrument === "floor" ? 0 : (req.expiryYears ?? 0),
    tenorYears: req.tenorYears,
    strike: req.strike,
    vol: req.vol,
    notional: req.notional ?? DEFAULT_NOTIONAL,
    couponRate: req.couponRate ?? DEFAULT_COUPON,
  };
  const curve = computeYieldCurve(req.curve);
  const base = priceOn(inputs, curve);
  const price = total(base.legs, (v) => v.price);
  const up = total(priceOn(inputs, bumped(curve, ONE_BP)).legs, (v) => v.price);
  const isBond = inputs.instrument === "bond-option";
  const move = isBond ? 1 : ONE_BP;
  const greeks: RateOptionGreeks = {
    delta: total(base.legs, (v) => v.delta) * move,
    gamma: total(base.legs, (v) => v.gamma) * move * move,
    vega: total(base.legs, (v) => v.vega) * 0.01,
    theta: total(base.legs, (v) => v.theta) / 365,
    dv01: up - price,
  };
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
    premium: isBond ? (price / inputs.notional) * 100 : price / inputs.notional / ONE_BP,
    premiumUnit: isBond ? "per100" : "bp",
    greeks,
    ...(base.caplets ? { caplets: base.caplets } : {}),
    computedAt: Date.now(),
  };
}
