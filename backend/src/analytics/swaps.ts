/**
 * Vanilla fixed-for-floating interest rate swaps off the single Nelson-Siegel curve.
 * The floating leg is valued as DF(start) - DF(end), so projection and discounting share
 * one curve (no basis). The fixed leg pays at `fixedFrequency` times a year.
 */

import type { NelsonSiegelParams, YieldCurvePoint } from "./types.ts";
import { computeYieldCurve, rateAt } from "./yield-curve.ts";

const ONE_BP = 0.0001;

export type SwapDirection = "pay-fixed" | "receive-fixed";

export interface SwapRequest {
  startYears: number; // 0 for spot starting
  tenorYears: number;
  fixedRate: number; // decimal
  direction: SwapDirection;
  notional: number;
  fixedFrequency?: number; // payments a year, default 2
  curve?: Partial<NelsonSiegelParams>;
}

export interface SwapResult {
  parRate: number;
  annuity: number; // PV of 1 a year on the fixed leg, per unit notional
  pv: number; // to the holder, in currency
  dv01: number; // PV change for +1bp across the curve
  pv01: number; // PV change for +1bp in the fixed rate
  theta: number; // PV change per calendar day, curve unchanged
}

type Curve = YieldCurvePoint[];

const discount = (curve: Curve, t: number): number => Math.exp(-rateAt(curve, t) * t);

const fixedTimes = (start: number, tenor: number, step: number): number[] =>
  Array.from({ length: Math.max(1, Math.round(tenor / step)) }, (_, i) =>
    Math.min(start + (i + 1) * step, start + tenor)
  );

function legs(req: SwapRequest, curve: Curve): { annuity: number; float: number } {
  const step = 1 / (req.fixedFrequency ?? 2);
  const times = fixedTimes(req.startYears, req.tenorYears, step);
  const annuity = times.reduce(
    (sum, t, i) => sum + (t - (times[i - 1] ?? req.startYears)) * discount(curve, t),
    0
  );
  const float = discount(curve, req.startYears) - discount(curve, req.startYears + req.tenorYears);
  return { annuity, float };
}

const sign = (d: SwapDirection): number => (d === "pay-fixed" ? 1 : -1);

const pvOn = (req: SwapRequest, curve: Curve): number => {
  const { annuity, float } = legs(req, curve);
  return sign(req.direction) * req.notional * (float - req.fixedRate * annuity);
};

export function priceSwap(req: SwapRequest): SwapResult {
  const curve = computeYieldCurve(req.curve);
  const { annuity, float } = legs(req, curve);
  const pv = pvOn(req, curve);
  const up = pvOn(
    req,
    curve.map((p) => ({ ...p, spotRate: p.spotRate + ONE_BP }))
  );
  const day = 1 / 365;
  const aged =
    req.startYears >= day
      ? pvOn({ ...req, startYears: req.startYears - day }, curve)
      : pvOn({ ...req, tenorYears: Math.max(day, req.tenorYears - day) }, curve);
  return {
    parRate: float / annuity,
    annuity,
    pv,
    dv01: up - pv,
    pv01: -sign(req.direction) * req.notional * annuity * ONE_BP,
    theta: aged - pv,
  };
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const SWAP_CHECKS: ((r: Partial<SwapRequest>) => string | null)[] = [
  (r) => (finite(r.startYears) && r.startYears >= 0 ? null : "startYears must be zero or more"),
  (r) => (finite(r.tenorYears) && r.tenorYears >= 0.25 ? null : "tenorYears must be at least 0.25"),
  (r) =>
    Number(r.startYears) + Number(r.tenorYears) <= 50
      ? null
      : "startYears plus tenorYears must be at most 50",
  (r) =>
    finite(r.fixedRate) && Math.abs(r.fixedRate) < 0.5 ? null : "fixedRate must be a decimal rate",
  (r) =>
    r.direction === "pay-fixed" || r.direction === "receive-fixed"
      ? null
      : "direction must be pay-fixed or receive-fixed",
  (r) => (finite(r.notional) && r.notional > 0 ? null : "notional must be positive"),
  (r) =>
    r.fixedFrequency === undefined || [1, 2, 4].includes(r.fixedFrequency)
      ? null
      : "fixedFrequency must be 1, 2 or 4",
];

export function validateSwapRequest(req: Partial<SwapRequest>): string | null {
  return SWAP_CHECKS.reduce<string | null>((p, check) => p ?? check(req), null);
}
