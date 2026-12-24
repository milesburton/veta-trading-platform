import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals, assertGreater } from "#veta/test-assert";
import { priceRateOption, validateRateOptionRequest } from "../analytics/rate-options.ts";
import { smileVol } from "../analytics/sabr.ts";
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

const SKEW = { beta: 0.5, rho: -0.3, nu: 0.5 };

test("[rate-options] a smile with no vol of vol at beta 1 prices like a flat vol", () => {
  const flat = priceRateOption(SWAPTION);
  const smile = priceRateOption({ ...SWAPTION, smile: { beta: 1, rho: 0, nu: 0 } });
  assertAlmostEquals(smile.price, flat.price, 1e-6);
  assertAlmostEquals(smile.greeks.vega, flat.greeks.vega, Math.abs(flat.greeks.vega) * 1e-4);
  assertEquals(flat.smile, undefined);
  assertEquals(flat.strikeVol, SWAPTION.vol);
});

test("[rate-options] the smile reprices each strike at its own vol", () => {
  const forward = priceRateOption(SWAPTION).forward;
  const low = { ...SWAPTION, side: "receiver" as const, strike: 0.03, smile: SKEW };
  const r = priceRateOption(low);
  assertAlmostEquals(r.strikeVol, smileVol(forward, 0.03, 1, 0.2, SKEW), 1e-12);
  assertGreater(r.strikeVol, 0.2);
  assertGreater(r.price, priceRateOption({ ...low, smile: undefined }).price);
  const atm = priceRateOption({ ...SWAPTION, strike: forward, smile: SKEW });
  assertAlmostEquals(atm.strikeVol, 0.2, 1e-10);
});

test("[rate-options] each caplet gets its own smile vol, and the curve is returned", () => {
  const r = priceRateOption({ ...CAP, strike: 0.03, smile: SKEW });
  const vols = (r.caplets ?? []).map((c) => c.vol);
  assertGreater(Math.max(...vols) - Math.min(...vols), 0.001);
  assertEquals(r.smile?.beta, 0.5);
  assertEquals(r.smileCurve?.length, 21);
  const curve = r.smileCurve ?? [];
  assertGreater(curve[0]?.vol ?? 0, curve.at(-1)?.vol ?? 0);
});

test("[rate-options] bond options default to beta 1", () => {
  assertEquals(priceRateOption({ ...BOND, smile: { rho: 0.2, nu: 0.3 } }).smile?.beta, 1);
});

test("[rate-options] smile vega is the change for one ATM vol point", () => {
  const req = { ...SWAPTION, smile: SKEW };
  const r = priceRateOption(req);
  const up = priceRateOption({ ...req, vol: 0.21 }).price;
  assertAlmostEquals(r.greeks.vega, up - r.price, Math.abs(r.greeks.vega) * 0.02);
});

test("[rate-options] smile parameters are validated", () => {
  const v = (smile: object) =>
    validateRateOptionRequest({ ...SWAPTION, smile } as RateOptionRequest);
  assertEquals(v({ rho: 1, nu: 0.3 }), "smile.rho must be between -1 and 1");
  assertEquals(v({ rho: 0, nu: -1 }), "smile.nu must be 0 to 5");
  assertEquals(v({ beta: 2, rho: 0, nu: 0.3 }), "smile.beta must be 0 to 1");
  assertEquals(v({ rho: 0 }), "smile.nu must be 0 to 5");
  assertEquals(v(SKEW), null);
});

const NORMAL = { ...SWAPTION, volType: "normal" as const, vol: 0.0085 };

test("[rate-options] normal vol: payer minus receiver still equals the forward swap (parity)", () => {
  const payer = priceRateOption(NORMAL);
  const receiver = priceRateOption({ ...NORMAL, side: "receiver" });
  const swap = payer.notional * payer.annuity * (payer.forward - NORMAL.strike);
  assertAlmostEquals(payer.price - receiver.price, swap, 1e-6);
  assertEquals(payer.volType, "normal");
  assertEquals(payer.vegaUnit, "bp");
});

test("[rate-options] normal vol: ATM premium is annuity × notional × σ √T / √(2π)", () => {
  const forward = priceRateOption(NORMAL).forward;
  const r = priceRateOption({ ...NORMAL, strike: forward });
  assertAlmostEquals(r.price, (r.notional * r.annuity * 0.0085) / Math.sqrt(2 * Math.PI), 1e-6);
});

test("[rate-options] equivalent vols round-trip between Black and normal", () => {
  const black = priceRateOption(SWAPTION);
  assert(black.equivalentVol !== undefined);
  assertGreater(black.equivalentVol, 0.006);
  assertGreater(0.012, black.equivalentVol);
  const normal = priceRateOption({ ...SWAPTION, volType: "normal", vol: black.equivalentVol });
  assertAlmostEquals(normal.price, black.price, black.price * 1e-6);
  assertAlmostEquals(normal.equivalentVol ?? 0, SWAPTION.vol, 1e-6);
});

test("[rate-options] normal vega is per 1bp of vol, bond options per 0.1 point", () => {
  const r = priceRateOption(NORMAL);
  const up = priceRateOption({ ...NORMAL, vol: 0.0086 }).price;
  assertAlmostEquals(r.greeks.vega, up - r.price, Math.abs(r.greeks.vega) * 0.01);
  assertEquals(priceRateOption({ ...BOND, volType: "normal", vol: 6 }).vegaUnit, "tenth-point");
  assertEquals(priceRateOption(SWAPTION).vegaUnit, "vol-point");
});

test("[rate-options] caps under normal vol price each caplet, with a normal smile too", () => {
  const flat = priceRateOption({ ...CAP, volType: "normal", vol: 0.009 });
  assertGreater(flat.price, 0);
  assertEquals(flat.equivalentVol, undefined);
  const smile = priceRateOption({
    ...CAP,
    strike: 0.03,
    volType: "normal",
    vol: 0.009,
    smile: { beta: 0, rho: 0.2, nu: 0.4 },
  });
  const vols = (smile.caplets ?? []).map((c) => c.vol);
  assertGreater(Math.max(...vols) - Math.min(...vols), 1e-5);
  assertEquals(
    validateRateOptionRequest({ ...CAP, volType: "bachelier" } as unknown as RateOptionRequest),
    "volType must be lognormal or normal"
  );
});
