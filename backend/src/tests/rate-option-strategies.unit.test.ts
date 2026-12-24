import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals, assertGreater } from "#veta/test-assert";
import {
  priceRateOptionStrategy,
  STRATEGY_TEMPLATES,
  strategyLegs,
  validateRateOptionStrategyRequest,
} from "../analytics/rate-option-strategies.ts";
import { priceRateOption } from "../analytics/rate-options.ts";
import type {
  RateOptionFamily,
  RateOptionStrategyId,
  RateOptionStrategyRequest,
} from "../analytics/types.ts";

const SWAPTION: RateOptionStrategyRequest = {
  family: "swaption",
  strategy: "straddle",
  expiryYears: 1,
  tenorYears: 5,
  strike: 0.04,
  vol: 0.2,
  notional: 10_000_000,
};

const CAPFLOOR: RateOptionStrategyRequest = {
  family: "capfloor",
  strategy: "risk-reversal",
  tenorYears: 5,
  strike: 0.04,
  vol: 0.25,
};

const BOND: RateOptionStrategyRequest = {
  family: "bond",
  strategy: "collar",
  expiryYears: 1,
  tenorYears: 10,
  strike: 100,
  vol: 0.06,
  couponRate: 0.045,
};

const BASES: Record<RateOptionFamily, RateOptionStrategyRequest> = {
  swaption: SWAPTION,
  capfloor: CAPFLOOR,
  bond: BOND,
};

const atm = (req: RateOptionStrategyRequest) =>
  priceRateOptionStrategy({ ...req, strategy: "straddle" }).forward;

test("[rate-option-strategies] a straddle costs the payer plus the receiver", () => {
  const straddle = priceRateOptionStrategy(SWAPTION);
  const payer = priceRateOption({ ...SWAPTION, instrument: "swaption", side: "payer" });
  const receiver = priceRateOption({ ...SWAPTION, instrument: "swaption", side: "receiver" });
  assertAlmostEquals(straddle.price, payer.price + receiver.price, 1e-6);
  assertAlmostEquals(straddle.greeks.vega, payer.greeks.vega + receiver.greeks.vega, 1e-6);
  assertEquals(straddle.label, "Straddle");
});

test("[rate-option-strategies] an at-the-money straddle has almost no delta", () => {
  const straddle = priceRateOptionStrategy({ ...SWAPTION, strike: atm(SWAPTION) });
  const payer = straddle.legs[0];
  assert(payer !== undefined);
  assertGreater(Math.abs(payer.greeks.delta) * 0.2, Math.abs(straddle.greeks.delta));
});

test("[rate-option-strategies] straddle breakevens sit a premium either side of the strike", () => {
  const r = priceRateOptionStrategy(SWAPTION);
  assertEquals(r.breakevens.length, 2);
  const [low, high] = r.breakevens as [number, number];
  const move =
    r.price / (r.notional * priceRateOption({ ...SWAPTION, instrument: "swaption" }).annuity);
  assertAlmostEquals(low, SWAPTION.strike - move, 2e-5);
  assertAlmostEquals(high, SWAPTION.strike + move, 2e-5);
  assertEquals(r.maxProfit, null);
  assertAlmostEquals(r.maxLoss ?? 0, r.price, 1e-6);
});

test("[rate-option-strategies] a payer spread has a bounded profile", () => {
  const r = priceRateOptionStrategy({ ...SWAPTION, strategy: "bull-spread", width: 0.005 });
  assertEquals(r.label, "Payer spread");
  assertGreater(r.price, 0);
  const annuity = priceRateOption({ ...SWAPTION, instrument: "swaption" }).annuity;
  const widthValue = 0.005 * r.notional * annuity;
  assertAlmostEquals(r.maxProfit ?? 0, widthValue - r.price, widthValue * 0.01);
  assertAlmostEquals(r.maxLoss ?? 0, r.price, r.price * 0.01);
});

test("[rate-option-strategies] butterflies and condors cost something and cannot lose more", () => {
  for (const strategy of ["butterfly", "condor"] as const) {
    const r = priceRateOptionStrategy({ ...SWAPTION, strategy, strike: atm(SWAPTION) });
    assertGreater(r.price, 0);
    assert(r.maxProfit !== null && r.maxProfit > 0);
    assertAlmostEquals(r.maxLoss ?? 0, r.price, r.price * 0.01);
  }
});

test("[rate-option-strategies] a short-heavy ratio spread loses without limit as rates rise", () => {
  const r = priceRateOptionStrategy({ ...SWAPTION, strategy: "ratio-spread" });
  assertEquals(r.maxLoss, null);
  assert(r.maxProfit !== null);
});

test("[rate-option-strategies] a cap-floor collar is long a cap and short a floor", () => {
  const r = priceRateOptionStrategy(CAPFLOOR);
  assertEquals(r.label, "Collar (long cap, short floor)");
  assertEquals(
    r.legs.map((l) => `${l.instrument}:${l.quantity}`),
    ["floor:-1", "cap:1"]
  );
  assertAlmostEquals(r.legs[0]?.strike ?? 0, 0.035, 1e-12);
  assertAlmostEquals(r.legs[1]?.strike ?? 0, 0.045, 1e-12);
  assertGreater(r.greeks.delta, 0);
});

test("[rate-option-strategies] a bond collar is long a put and short a call, in price points", () => {
  const r = priceRateOptionStrategy(BOND);
  assertEquals(r.premiumUnit, "per100");
  assertEquals(
    r.legs.map((l) => `${l.side}:${l.strike}:${l.quantity}`),
    ["put:98:1", "call:102:-1"]
  );
  // Without the bond itself the collar is open both ways: it gains as the price falls.
  assertEquals(r.maxProfit, null);
  assertEquals(r.maxLoss, null);
  assertGreater(0, r.greeks.delta);
});

test("[rate-option-strategies] every template prices for every family", () => {
  const ids = Object.keys(STRATEGY_TEMPLATES) as Exclude<RateOptionStrategyId, "custom">[];
  for (const family of Object.keys(BASES) as RateOptionFamily[]) {
    for (const strategy of ids) {
      const req = { ...BASES[family], strategy };
      assertEquals(validateRateOptionStrategyRequest(req), null);
      const r = priceRateOptionStrategy(req);
      assertEquals(r.legs.length, STRATEGY_TEMPLATES[strategy].legs.length);
      assertGreater(r.payoff.length, 80);
      assert(r.payoff.every((p, i) => i === 0 || p.forward > (r.payoff[i - 1]?.forward ?? 0)));
      assert(Number.isFinite(r.price) && Number.isFinite(r.greeks.dv01));
    }
  }
});

test("[rate-option-strategies] custom legs keep their own strikes, sizes and vols", () => {
  const req: RateOptionStrategyRequest = {
    ...SWAPTION,
    strategy: "custom",
    legs: [
      { kind: "up", strike: 0.042, quantity: 2 },
      { kind: "down", strike: 0.038, quantity: -1, vol: 0.25 },
    ],
  };
  assertEquals(strategyLegs(req).length, 2);
  const r = priceRateOptionStrategy(req);
  assertEquals(r.label, "Custom");
  assertEquals(r.legs[1]?.vol, 0.25);
  const payer = priceRateOption({ ...SWAPTION, instrument: "swaption", strike: 0.042 });
  assertAlmostEquals(r.legs[0]?.pv ?? 0, 2 * payer.price, 1e-6);
  assertAlmostEquals(r.legs[0]?.greeks.vega ?? 0, 2 * payer.greeks.vega, 1e-6);
});

test("[rate-option-strategies] validation names the problem", () => {
  const v = validateRateOptionStrategyRequest;
  assert(v({ ...SWAPTION, family: "fx" as RateOptionFamily })?.startsWith("family must be"));
  assert(v({ ...SWAPTION, strategy: "x" as RateOptionStrategyId })?.startsWith("strategy must"));
  assertEquals(v({ ...SWAPTION, width: -1 }), "width must be a positive number");
  assertEquals(v({ ...SWAPTION, strategy: "custom" }), "custom strategies need 1 to 8 legs");
  assertEquals(
    v({ ...SWAPTION, strategy: "custom", legs: [{ kind: "up", strike: 0.04, quantity: 0 }] }),
    "leg 1: quantity must be non-zero and at most 100 either way"
  );
  assertEquals(
    v({ ...SWAPTION, strategy: "strangle", strike: 0.004, width: 0.005 }),
    "leg 1: strike must be a positive number"
  );
  assertEquals(
    v({ ...BOND, expiryYears: undefined }),
    "leg 1: expiryYears must be a positive number"
  );
});

test("[rate-option-strategies] a smile flows to every leg and returns the curve", () => {
  const smile = { beta: 0.5, rho: -0.3, nu: 0.5 };
  const flat = priceRateOptionStrategy({ ...SWAPTION, strategy: "risk-reversal" });
  const skewed = priceRateOptionStrategy({ ...SWAPTION, strategy: "risk-reversal", smile });
  const [put, call] = skewed.legs;
  assertGreater(put?.vol ?? 0, call?.vol ?? 0);
  // Negative rho makes the short receiver dearer than the long payer, so the risk reversal cheapens.
  assertGreater(flat.price, skewed.price);
  assertEquals(skewed.smileCurve?.length, 21);
  assertEquals(flat.smileCurve, undefined);
  assertEquals(
    validateRateOptionStrategyRequest({ ...SWAPTION, smile: { rho: 2, nu: 0.3 } }),
    "leg 1: smile.rho must be between -1 and 1"
  );
});

test("[rate-option-strategies] normal vol flows to every leg", () => {
  const r = priceRateOptionStrategy({ ...SWAPTION, volType: "normal", vol: 0.0085 });
  assertEquals(r.volType, "normal");
  assertEquals(r.vegaUnit, "bp");
  assert(r.legs.every((leg) => leg.vol === 0.0085));
  assertGreater(r.price, 0);
});
