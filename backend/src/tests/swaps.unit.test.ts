import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals } from "#veta/test-assert";
import { priceSwap, type SwapRequest, validateSwapRequest } from "../analytics/swaps.ts";

const SPOT_5Y: SwapRequest = {
  startYears: 0,
  tenorYears: 5,
  fixedRate: 0.04,
  direction: "pay-fixed",
  notional: 100_000_000,
};

test("a swap struck at its par rate is worth nothing", () => {
  const par = priceSwap(SPOT_5Y).parRate;
  assertAlmostEquals(priceSwap({ ...SPOT_5Y, fixedRate: par }).pv, 0, 1e-4);
});

test("paying fixed below par is worth what receiving it costs", () => {
  const pay = priceSwap(SPOT_5Y);
  const receive = priceSwap({ ...SPOT_5Y, direction: "receive-fixed" });
  assertAlmostEquals(pay.pv, -receive.pv, 1e-6);
  assertAlmostEquals(pay.dv01, -receive.dv01, 1e-6);
});

test("pv equals notional × annuity × (par - fixed) for the payer", () => {
  const r = priceSwap(SPOT_5Y);
  assertAlmostEquals(r.pv, SPOT_5Y.notional * r.annuity * (r.parRate - 0.04), 1e-4);
  assertAlmostEquals(r.pv01, -SPOT_5Y.notional * r.annuity * 0.0001, 1e-6);
});

test("a payer gains when rates rise; dv01 scales with tenor", () => {
  const five = priceSwap(SPOT_5Y);
  const ten = priceSwap({ ...SPOT_5Y, tenorYears: 10 });
  assert(five.dv01 > 0);
  assert(ten.dv01 > 1.5 * five.dv01);
});

test("annual payments have a lower annuity than semi-annual by a couple of percent", () => {
  const annual = priceSwap({ ...SPOT_5Y, fixedFrequency: 1 }).annuity;
  const semi = priceSwap(SPOT_5Y).annuity;
  assert(annual < semi);
  assert((semi - annual) / semi < 0.03);
});

test("forward-starting swap has the forward's par rate and a theta", () => {
  const fwd = priceSwap({ ...SPOT_5Y, startYears: 1 });
  assert(fwd.parRate > 0);
  assert(Number.isFinite(fwd.theta));
  assert(fwd.theta !== 0);
});

test("validation names the first bad field", () => {
  assertEquals(validateSwapRequest(SPOT_5Y), null);
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, startYears: -1 }),
    "startYears must be zero or more"
  );
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, tenorYears: 0.1 }),
    "tenorYears must be at least 0.25"
  );
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, startYears: 30, tenorYears: 30 }),
    "startYears plus tenorYears must be at most 50"
  );
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, fixedRate: 4 }),
    "fixedRate must be a decimal rate"
  );
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, direction: "long" as never }),
    "direction must be pay-fixed or receive-fixed"
  );
  assertEquals(validateSwapRequest({ ...SPOT_5Y, notional: 0 }), "notional must be positive");
  assertEquals(
    validateSwapRequest({ ...SPOT_5Y, fixedFrequency: 3 }),
    "fixedFrequency must be 1, 2 or 4"
  );
});
