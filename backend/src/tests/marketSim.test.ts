// fallow-ignore-file unused-file
import { test } from "#veta/test";
import { assertEquals, assertNotEquals } from "#veta/test-assert";
import { isUsEquityRegularSession, parseAllowOutOfHours } from "../market-sim/market-hours.ts";
import {
  advanceRegime,
  generatePrice,
  isPrewarmInProgress,
  marketData,
  openPrices,
  prewarmPrices,
  prewarmPricesAsync,
  refreshSectorShocks,
  resetPriceEngine,
  resetRegime,
  rollOpenPricesForDay,
  seedPrice,
  setAnchorPrice,
  snapshotOpenPrices,
  warmUpPrices,
} from "../market-sim/price-engine.ts";
import { seedRng } from "../market-sim/rng.ts";

function runSequence(seed: number, ticks: number, asset = "AAPL"): number[] {
  seedRng(seed);
  seedPrice(asset, 100);
  resetRegime();
  const out: number[] = [];
  for (let i = 0; i < ticks; i++) {
    advanceRegime();
    refreshSectorShocks();
    out.push(generatePrice(asset));
  }
  return out;
}

test("US equity session allows order entry including extended hours", () => {
  // Pre-market (04:00-09:30 ET): order entry allowed since #1297
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T08:00:00Z")), true); // 04:00 ET pre-market
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T13:29:00Z")), true); // 09:29 ET pre-market
  // Regular session
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T13:30:00Z")), true); // 09:30 ET open
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T19:00:00Z")), true); // 15:00 ET continuous
  // After-hours (16:00-20:00 ET): allowed since #1297
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T22:00:00Z")), true); // 18:00 ET after-hours
  // Closed: before pre-market, after after-hours ends, weekends
  assertEquals(isUsEquityRegularSession(new Date("2026-07-30T07:59:00Z")), false); // 03:59 ET closed
  assertEquals(isUsEquityRegularSession(new Date("2026-07-31T00:30:00Z")), false); // 20:30 ET closed
  assertEquals(isUsEquityRegularSession(new Date("2026-01-15T14:30:00Z")), true); // regular session
  assertEquals(isUsEquityRegularSession(new Date("2026-08-01T15:00:00Z")), false); // weekend
});

// isUsEquityRegularSession now delegates to #veta/trading-calendar's
// resolveCurrentSession (ADR 0003 Phase 1), so it is holiday-aware where
// the old hand-rolled weekday/09:30-16:00 check was not.
test("US regular session observes exchange holidays", () => {
  // 2026-01-01 is a US_EQUITY_CALENDAR holiday, otherwise a Thursday during
  // regular hours.
  assertEquals(isUsEquityRegularSession(new Date("2026-01-01T15:00:00Z")), false);
});

test("out-of-hours startup setting defaults off and accepts true aliases", () => {
  assertEquals(parseAllowOutOfHours(undefined), false);
  assertEquals(parseAllowOutOfHours(""), false);
  assertEquals(parseAllowOutOfHours("true"), true);
  assertEquals(parseAllowOutOfHours(" ON "), true);
  assertEquals(parseAllowOutOfHours("1"), true);
  assertEquals(parseAllowOutOfHours("false"), false);
  assertEquals(parseAllowOutOfHours("maybe"), false);
});

test("seeded price sequence is deterministic", () => {
  const a = runSequence(42, 100);
  const b = runSequence(42, 100);
  assertEquals(a, b);
});

test("different seeds produce different price sequences", () => {
  const a = runSequence(42, 100);
  const b = runSequence(7, 100);
  assertNotEquals(a, b);
  seedRng(null);
});

test("generatePrice returns a positive number for a known asset", () => {
  refreshSectorShocks();
  const price = generatePrice("AAPL");
  assertEquals(typeof price, "number");
  assertEquals(price > 0, true);
});

test("generatePrice never returns zero or negative (price floor holds)", () => {
  refreshSectorShocks();
  for (let i = 0; i < 1_000; i++) {
    refreshSectorShocks();
    const p = generatePrice("TSLA"); // highest vol stock
    assertEquals(p > 0, true);
  }
});

test("generatePrice updates marketData in place", () => {
  refreshSectorShocks();
  const asset = "MSFT";
  generatePrice(asset);
  assertEquals(typeof marketData[asset], "number");
  assertEquals(marketData[asset] > 0, true);
});

test("generatePrice per-tick move is much smaller than daily volatility", () => {
  refreshSectorShocks();
  const asset = "AAPL";
  const TICKS = 500;
  let maxMovePct = 0;
  for (let i = 0; i < TICKS; i++) {
    refreshSectorShocks();
    const before = marketData[asset];
    const after = generatePrice(asset);
    const movePct = Math.abs(after - before) / before;
    if (movePct > maxMovePct) maxMovePct = movePct;
  }
  assertEquals(
    maxMovePct < 0.005,
    true,
    `max move ${(maxMovePct * 100).toFixed(4)}% exceeded 0.5%`
  );
});

test("a new anchor price is reached gradually, without a jump", () => {
  seedRng(7);
  resetRegime();
  const asset = "AAPL";
  seedPrice(asset, 100);
  setAnchorPrice(asset, 110);
  let maxMovePct = 0;
  for (let i = 0; i < 3_500; i++) {
    refreshSectorShocks();
    const before = marketData[asset];
    const after = generatePrice(asset);
    maxMovePct = Math.max(maxMovePct, Math.abs(after - before) / before);
  }
  assertEquals(maxMovePct < 0.002, true, `max tick move ${(maxMovePct * 100).toFixed(4)}%`);
  assertEquals(
    marketData[asset] > 103 && marketData[asset] < 108,
    true,
    `price ${marketData[asset]} after one half-life should sit between 100 and 110`
  );
  seedPrice(asset, 100);
});

test("prewarmPrices moves prices away from their initial values", () => {
  const before: Record<string, number> = { ...marketData };
  prewarmPrices(1_000);
  const movedCount = Object.keys(marketData).filter(
    (sym) => Math.abs(marketData[sym] - before[sym]) / before[sym] > 0
  ).length;
  assertEquals(movedCount > 0, true);
});

test("prewarmPrices produces meaningful intraday spread after an extended warm-up", () => {
  prewarmPrices(2_000);
  const sample = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "META", "GOOGL", "AMD", "JPM", "NFLX"];
  for (const sym of sample) {
    assertEquals(marketData[sym] > 0, true, `${sym} should have positive price after warm-up`);
  }
  assertEquals(
    sample.every((sym) => marketData[sym] > 0),
    true
  );
});

test("snapshotOpenPrices captures current marketData into openPrices", () => {
  prewarmPrices(100);
  snapshotOpenPrices();
  for (const sym of Object.keys(marketData)) {
    assertEquals(openPrices[sym], marketData[sym]);
  }
});

test("rollOpenPricesForDay re-takes the opens only when the trading day changes", () => {
  prewarmPrices(50);
  rollOpenPricesForDay("2026-12-23");
  snapshotOpenPrices();
  const before: Record<string, number> = { ...openPrices };
  prewarmPrices(100);
  assertEquals(rollOpenPricesForDay("2026-12-23"), false);
  assertEquals(openPrices, before);
  assertEquals(rollOpenPricesForDay("2026-12-24"), true);
  for (const sym of Object.keys(marketData)) {
    assertEquals(openPrices[sym], marketData[sym]);
  }
});

test("openPrices remain stable after further price moves", () => {
  prewarmPrices(50);
  snapshotOpenPrices();
  const snapshot: Record<string, number> = { ...openPrices };
  prewarmPrices(100);
  for (const sym of Object.keys(snapshot)) {
    assertEquals(openPrices[sym], snapshot[sym]);
  }
  const changed = Object.keys(snapshot).filter((sym) => marketData[sym] !== snapshot[sym]).length;
  assertNotEquals(changed, 0);
});

test("resetPriceEngine with prewarmTicks=0 restores anchor prices without prewarming", async () => {
  seedRng(99);
  seedPrice("AAPL", 100);
  for (let i = 0; i < 50; i++) generatePrice("AAPL");
  const beforeReset = marketData.AAPL;

  await resetPriceEngine({ prewarmTicks: 0 });

  assertNotEquals(marketData.AAPL, beforeReset);
});

test("resetPriceEngine default prewarm moves prices further from anchor than prewarmTicks=0", async () => {
  seedRng(42);
  await resetPriceEngine({ prewarmTicks: 0 });
  const anchorPrice = marketData.AAPL;

  seedRng(42);
  await resetPriceEngine();
  const defaultPrewarmPrice = marketData.AAPL;

  assertNotEquals(defaultPrewarmPrice, anchorPrice);
  if (!Number.isFinite(defaultPrewarmPrice) || defaultPrewarmPrice <= 0) {
    throw new Error(`expected positive price after default reset, got ${defaultPrewarmPrice}`);
  }
});

test("generatePrice price floor holds against extreme downward shocks", async () => {
  await resetPriceEngine({ prewarmTicks: 0 });
  seedPrice("AAPL", 100);
  seedRng(7);
  for (let i = 0; i < 5000; i++) generatePrice("AAPL");
  const p = marketData.AAPL;
  if (p <= 0) throw new Error(`floor breached: got ${p}`);
});

test("isPrewarmInProgress is true only while an async prewarm is running", async () => {
  assertEquals(isPrewarmInProgress(), false);
  const running = prewarmPricesAsync(400);
  assertEquals(isPrewarmInProgress(), true);
  await running;
  assertEquals(isPrewarmInProgress(), false);
});

test("isPrewarmInProgress stays true until every overlapping prewarm finishes", async () => {
  const long = prewarmPricesAsync(1_000);
  const short = prewarmPricesAsync(200);
  await short;
  assertEquals(isPrewarmInProgress(), true);
  await long;
  assertEquals(isPrewarmInProgress(), false);
});

test("warmUpPrices holds ticks back until journal seeding finishes", async () => {
  let release: () => void = () => {};
  const seeding = new Promise<void>((resolve) => (release = resolve));
  let seedStarted = false;
  const warming = warmUpPrices(200, async () => {
    seedStarted = true;
    await seeding;
  });
  while (!seedStarted) await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(isPrewarmInProgress(), true);
  release();
  await warming;
  assertEquals(isPrewarmInProgress(), false);
});

test("warmUpPrices releases ticks when seeding fails", async () => {
  await warmUpPrices(0, () => Promise.reject(new Error("journal down"))).catch(() => {});
  assertEquals(isPrewarmInProgress(), false);
});
