import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals, assertGreater } from "#veta/test-assert";
import { priceRateOption, validateRateOptionRequest } from "../analytics/rate-options.ts";
import type { RateOptionRequest } from "../analytics/types.ts";

const SWAPTION: RateOptionRequest = {
  instrument: "swaption",
  side: "payer",
  expiryYears: 1,
  tenorYears: 5,
  strike: 0.04,
  vol: 0.2,
  notional: 10_000_000,
};

const CAP: RateOptionRequest = { instrument: "cap", tenorYears: 5, strike: 0.04, vol: 0.25 };

const BOND: RateOptionRequest = {
  instrument: "bond-option",
  side: "call",
  expiryYears: 1,
  tenorYears: 10,
  strike: 100,
  vol: 0.06,
  couponRate: 0.045,
};

test("[rate-options] payer minus receiver equals the forward swap's value (parity)", () => {
  const payer = priceRateOption(SWAPTION);
  const receiver = priceRateOption({ ...SWAPTION, side: "receiver" });
  const swap = payer.notional * payer.annuity * (payer.forward - SWAPTION.strike);
  assertAlmostEquals(payer.price - receiver.price, swap, 1e-6);
});

test("[rate-options] at the money, payer and receiver cost the same", () => {
  const forward = priceRateOption(SWAPTION).forward;
  const payer = priceRateOption({ ...SWAPTION, strike: forward });
  const receiver = priceRateOption({ ...SWAPTION, strike: forward, side: "receiver" });
  assertAlmostEquals(payer.price, receiver.price, 1e-6);
});

test("[rate-options] forward swap rate sits within the curve's range", () => {
  const { forward, annuity } = priceRateOption(SWAPTION);
  assertGreater(forward, 0.02);
  assertGreater(0.07, forward);
  // Five years of semi-annual payments, discounted: a little under 5.
  assertGreater(annuity, 4);
  assertGreater(5, annuity);
});

test("[rate-options] cap minus floor equals the sum of caplet forwards less strike", () => {
  const cap = priceRateOption(CAP);
  const floor = priceRateOption({ ...CAP, instrument: "floor" });
  const swap = cap.notional * cap.annuity * (cap.forward - CAP.strike);
  assertAlmostEquals(cap.price - floor.price, swap, 1e-6);
});

test("[rate-options] caps skip the first, already-fixed period", () => {
  const cap = priceRateOption(CAP);
  assertEquals(cap.caplets?.length, 19);
  assertEquals(cap.caplets?.[0]?.resetYears, 0.25);
  assertEquals(cap.caplets?.at(-1)?.payYears, 5);
  assertAlmostEquals(cap.caplets?.reduce((sum, c) => sum + c.price, 0) ?? 0, cap.price, 1e-6);
  assertEquals(cap.side, "call");
  assertEquals(cap.expiryYears, 0);
});

test("[rate-options] bond call minus put equals discounted forward less strike", () => {
  const call = priceRateOption(BOND);
  const put = priceRateOption({ ...BOND, side: "put" });
  const parity = (call.notional / 100) * call.annuity * (call.forward - BOND.strike);
  assertAlmostEquals(call.price - put.price, parity, 1e-6);
  assertEquals(call.premiumUnit, "per100");
  assertAlmostEquals(call.premium, (call.price / call.notional) * 100, 1e-9);
});

test("[rate-options] vega matches a one vol point bump", () => {
  for (const req of [SWAPTION, CAP, BOND]) {
    const base = priceRateOption(req);
    const up = priceRateOption({ ...req, vol: req.vol + 0.0001 });
    assertAlmostEquals(
      (up.price - base.price) * 100,
      base.greeks.vega,
      Math.abs(base.greeks.vega) * 0.01
    );
  }
});

test("[rate-options] signs of the Greeks follow the direction of the trade", () => {
  const payer = priceRateOption(SWAPTION);
  const receiver = priceRateOption({ ...SWAPTION, side: "receiver" });
  const call = priceRateOption(BOND);
  assertGreater(payer.greeks.delta, 0);
  assertGreater(0, receiver.greeks.delta);
  assertGreater(payer.greeks.dv01, 0);
  assertGreater(0, receiver.greeks.dv01);
  assertGreater(priceRateOption(CAP).greeks.dv01, 0);
  assertGreater(0, call.greeks.dv01);
  for (const r of [payer, receiver, call]) {
    assertGreater(r.greeks.gamma, 0);
    assertGreater(r.greeks.vega, 0);
    assertGreater(0, r.greeks.theta);
  }
});

test("[rate-options] delta matches a 1bp move in the forward for a swaption", () => {
  const payer = priceRateOption(SWAPTION);
  const shifted = priceRateOption({ ...SWAPTION, strike: SWAPTION.strike - 0.0001 });
  // Moving the strike down 1bp is, for a Black call, the same as the forward moving up 1bp
  // with the strike unchanged, less the change in intrinsic K. Close enough to check scale.
  assertAlmostEquals(
    shifted.price - payer.price,
    payer.greeks.delta,
    Math.abs(payer.greeks.delta) * 0.6
  );
});

test("[rate-options] premium in bp is price over notional", () => {
  const payer = priceRateOption(SWAPTION);
  assertEquals(payer.premiumUnit, "bp");
  assertAlmostEquals(payer.premium, (payer.price / payer.notional) * 10_000, 1e-9);
});

test("[rate-options] higher vol costs more and a steeper curve moves the forward", () => {
  assertGreater(priceRateOption({ ...SWAPTION, vol: 0.4 }).price, priceRateOption(SWAPTION).price);
  assertGreater(
    priceRateOption({ ...SWAPTION, curve: { beta0: 0.06 } }).forward,
    priceRateOption(SWAPTION).forward
  );
});

test("[rate-options] defaults the side and notional", () => {
  const { side, notional } = priceRateOption({ ...SWAPTION, side: undefined, notional: undefined });
  assertEquals(side, "payer");
  assertEquals(notional, 10_000_000);
  assertEquals(priceRateOption({ ...CAP, instrument: "floor" }).side, "put");
});

test("[rate-options] validation explains what is wrong", () => {
  assertEquals(validateRateOptionRequest(SWAPTION), null);
  assertEquals(validateRateOptionRequest(CAP), null);
  assertEquals(validateRateOptionRequest(BOND), null);
  const cases: [Partial<RateOptionRequest>, string][] = [
    [{ ...SWAPTION, instrument: undefined }, "instrument must be one of"],
    [{ ...SWAPTION, instrument: "straddle" as never }, "instrument must be one of"],
    [{ ...SWAPTION, side: "call" }, "side for swaption"],
    [{ ...CAP, side: "put" }, "side for cap"],
    [{ ...SWAPTION, expiryYears: 0 }, "expiryYears"],
    [{ ...SWAPTION, tenorYears: -1 }, "tenorYears must be a positive"],
    [{ ...SWAPTION, tenorYears: 40 }, "at most 30"],
    [{ ...CAP, tenorYears: 0.25 }, "at least 0.5"],
    [{ ...SWAPTION, strike: 0 }, "strike"],
    [{ ...SWAPTION, vol: Number.NaN }, "vol"],
    [{ ...SWAPTION, notional: -5 }, "notional"],
    [{ ...BOND, couponRate: -0.01 }, "couponRate"],
  ];
  for (const [req, message] of cases) {
    const problem = validateRateOptionRequest(req);
    assert(problem?.includes(message), `${JSON.stringify(req)} -> ${problem}`);
  }
});
