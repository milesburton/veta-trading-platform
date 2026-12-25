import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals, assertExists } from "#veta/test-assert";
import { exerciseSchedule, MEAN_REVERSION } from "../analytics/bermudan.ts";
import { priceRateOption, validateRateOptionRequest } from "../analytics/rate-options.ts";
import type { RateOptionRequest, RateOptionResponse } from "../analytics/types.ts";

/** A 10nc2: first exercise in 2 years, annually after that, into a swap ending in 10 years. */
const TEN_NC_TWO: RateOptionRequest = {
  instrument: "swaption",
  side: "payer",
  expiryYears: 2,
  tenorYears: 8,
  strike: 0.04,
  vol: 0.2,
  notional: 100_000_000,
  exercise: "bermudan",
};

const european = (expiryYears: number, over: Partial<RateOptionRequest> = {}): number =>
  priceRateOption({
    ...TEN_NC_TWO,
    ...over,
    exercise: "european",
    expiryYears,
    tenorYears: 10 - expiryYears,
  }).price;

const detail = (r: RateOptionResponse) => {
  assertExists(r.bermudan);
  return r.bermudan;
};

test("[bermudan] the schedule runs from the first date to before the co-terminal maturity", () => {
  assertEquals(exerciseSchedule(2, 8, 1), [2, 3, 4, 5, 6, 7, 8, 9]);
  assertEquals(exerciseSchedule(1, 2, 0.5), [1, 1.5, 2, 2.5]);
  assertEquals(exerciseSchedule(0.3, 0.5, 1), [0.3], "always at least the first date");
});

test("[bermudan] is worth at least every co-terminal European it can become", () => {
  for (const [side, strike] of [
    ["payer", 0.03],
    ["payer", 0.05],
    ["receiver", 0.04],
  ] as const) {
    const r = priceRateOption({ ...TEN_NC_TWO, side, strike });
    const coterminal = [2, 3, 4, 5, 6, 7, 8, 9].map((e) => european(e, { side, strike }));
    assert(r.price >= Math.max(...coterminal), `${side} ${strike}: ${r.price}`);
    assertAlmostEquals(detail(r).switchPremium, r.price - detail(r).europeanPrice, 1e-6);
  }
});

test("[bermudan] the tree is calibrated to the first-date European at the quoted vol", () => {
  const r = priceRateOption(TEN_NC_TWO);
  assertAlmostEquals(detail(r).europeanPrice, european(2), 1e-6);
  assert(detail(r).hwSigma > 0.001 && detail(r).hwSigma < 0.05, `sigma ${detail(r).hwSigma}`);
  assertEquals(detail(r).meanReversion, MEAN_REVERSION);
  assertEquals(detail(r).exerciseDates, [2, 3, 4, 5, 6, 7, 8, 9]);
});

test("[bermudan] with one exercise date it is the European", () => {
  const r = priceRateOption({ ...TEN_NC_TWO, expiryYears: 9, tenorYears: 1 });
  assertAlmostEquals(r.price, european(9), 1);
});

test("[bermudan] more exercise dates and more vol are worth more", () => {
  const annual = priceRateOption(TEN_NC_TWO).price;
  const semi = priceRateOption({ ...TEN_NC_TWO, exerciseEveryYears: 0.5 }).price;
  const higherVol = priceRateOption({ ...TEN_NC_TWO, vol: 0.25 }).price;
  assert(semi >= annual, `semi ${semi} vs annual ${annual}`);
  assert(higherVol > annual);
});

test("[bermudan] the price moves smoothly as the dates come closer", () => {
  const prices = [0, 1, 2, 3, 4, 5].map(
    (d) => priceRateOption({ ...TEN_NC_TWO, expiryYears: 2 - d / 365 }).price
  );
  const steps = prices.slice(1).map((p, i) => p - prices[i]);
  assert(
    steps.every((s) => s < 0 && s > -5_000),
    `daily changes ${steps.map(Math.round).join(", ")}`
  );
  const r = priceRateOption(TEN_NC_TWO);
  assertAlmostEquals(r.greeks.theta, steps[0], 1);
});

test("[bermudan] greeks: a payer gains when rates rise, a receiver loses; both have vega", () => {
  const payer = priceRateOption(TEN_NC_TWO);
  const receiver = priceRateOption({ ...TEN_NC_TWO, side: "receiver" });
  assert(payer.greeks.dv01 > 0 && receiver.greeks.dv01 < 0);
  assertEquals(payer.greeks.delta, payer.greeks.dv01, "delta is the curve DV01");
  assert(payer.greeks.vega > 0 && receiver.greeks.vega > 0);
  assertEquals(
    [payer.exercise, payer.premiumUnit, payer.equivalentVol],
    ["bermudan", "bp", undefined]
  );
});

test("[bermudan] prices on a normal vol too", () => {
  const r = priceRateOption({ ...TEN_NC_TWO, volType: "normal", vol: 0.009 });
  assert(r.price > detail(r).europeanPrice);
  assertEquals(r.vegaUnit, "bp");
});

test("[bermudan] validation", () => {
  assertEquals(validateRateOptionRequest(TEN_NC_TWO), null);
  assertEquals(
    validateRateOptionRequest({ ...TEN_NC_TWO, exercise: "american" as never }),
    "exercise must be european or bermudan"
  );
  assertEquals(
    validateRateOptionRequest({
      instrument: "cap",
      tenorYears: 5,
      strike: 0.04,
      vol: 0.2,
      exercise: "bermudan",
    }),
    "bermudan exercise is for swaptions only"
  );
  assertEquals(
    validateRateOptionRequest({ ...TEN_NC_TWO, exerciseEveryYears: 0.25 }),
    "exerciseEveryYears must be 0.5 or 1"
  );
});

test("[bermudan] a European request still says so", () => {
  assertEquals(priceRateOption({ ...TEN_NC_TWO, exercise: undefined }).exercise, "european");
});
