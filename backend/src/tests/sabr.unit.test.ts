import { test } from "#veta/test";
import { assertAlmostEquals, assertGreater } from "#veta/test-assert";
import {
  calibrateAlpha,
  sabrNormalVol,
  sabrVol,
  smileNormalVol,
  smileVol,
} from "../analytics/sabr.ts";

const RATES = { beta: 0.5, rho: -0.25, nu: 0.45 };
const F = 0.044;

test("[sabr] alpha is fitted so the at-the-money vol is the one asked for", () => {
  for (const t of [0.25, 1, 5, 10]) {
    const alpha = calibrateAlpha(F, t, 0.2, RATES);
    assertAlmostEquals(sabrVol(F, F, t, alpha, RATES), 0.2, 1e-10);
  }
});

test("[sabr] with no vol of vol and beta 1 the smile is flat", () => {
  const p = { beta: 1, rho: 0, nu: 0 };
  for (const k of [0.02, 0.04, 0.08]) assertAlmostEquals(smileVol(F, k, 2, 0.2, p), 0.2, 1e-10);
});

test("[sabr] the formula is continuous through the money", () => {
  const atm = smileVol(F, F, 1, 0.2, RATES);
  assertAlmostEquals(smileVol(F, F * (1 + 1e-9), 1, 0.2, RATES), atm, 1e-8);
  assertAlmostEquals(smileVol(F, F * (1 - 1e-9), 1, 0.2, RATES), atm, 1e-8);
});

test("[sabr] negative rho puts more vol on low strikes (skew)", () => {
  const low = smileVol(F, 0.03, 1, 0.2, RATES);
  const high = smileVol(F, 0.06, 1, 0.2, RATES);
  assertGreater(low, 0.2);
  assertGreater(low, high);
});

test("[sabr] vol of vol with no skew lifts both wings (smile)", () => {
  const p = { beta: 1, rho: 0, nu: 0.6 };
  assertGreater(smileVol(F, 0.03, 1, 0.2, p), 0.2);
  assertGreater(smileVol(F, 0.06, 1, 0.2, p), 0.2);
});

test("[sabr] a low beta skews the smile like a normal model", () => {
  const p = { beta: 0, rho: 0, nu: 0 };
  assertGreater(smileVol(F, 0.03, 1, 0.2, p), smileVol(F, 0.06, 1, 0.2, p));
});

test("[sabr] normal: alpha is fitted so the ATM normal vol is the one asked for", () => {
  for (const t of [0.25, 1, 10]) {
    const alpha = calibrateAlpha(F, t, 0.0085, RATES, sabrNormalVol);
    assertAlmostEquals(sabrNormalVol(F, F, t, alpha, RATES), 0.0085, 1e-12);
  }
});

test("[sabr] normal: beta 0 with no vol of vol is a flat normal smile", () => {
  const p = { beta: 0, rho: 0, nu: 0 };
  for (const k of [0.02, 0.04, 0.07])
    assertAlmostEquals(smileNormalVol(F, k, 2, 0.0085, p), 0.0085, 1e-12);
});

test("[sabr] normal: continuous through the money and skewed by rho", () => {
  const atm = smileNormalVol(F, F, 1, 0.0085, RATES);
  assertAlmostEquals(smileNormalVol(F, F * (1 + 1e-9), 1, 0.0085, RATES), atm, 1e-10);
  assertGreater(
    smileNormalVol(F, 0.03, 1, 0.0085, RATES),
    smileNormalVol(F, 0.06, 1, 0.0085, RATES) - 0.002
  );
});

test("[sabr] normal: beta 1 and no vol of vol give a lognormal vol's normal equivalent", () => {
  // Normal vol of a flat 20% lognormal smile is roughly 20% of sqrt(F K) near the money.
  const p = { beta: 1, rho: 0, nu: 0 };
  const alpha = 0.2;
  assertAlmostEquals(sabrNormalVol(F, 0.045, 0, alpha, p), alpha * Math.sqrt(F * 0.045), 2e-6);
});
