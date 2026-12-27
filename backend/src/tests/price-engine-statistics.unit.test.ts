import { test } from "#veta/test";
import { assert } from "#veta/test-assert";
import { COMMODITY_ASSET_MAP } from "../market-sim/commodity-assets.ts";
import { FX_ASSET_MAP } from "../market-sim/fx-assets.ts";
import {
  advanceRegime,
  generatePrice,
  marketData,
  refreshSectorShocks,
  resetRegime,
  reversionPerTick,
  seedPrice,
  setAnchorPrice,
} from "../market-sim/price-engine.ts";
import { seedRng } from "../market-sim/rng.ts";
import { ASSET_MAP } from "../market-sim/sp500-assets.ts";

const TICKS_PER_DAY = 93_600;
const TICKS_PER_MINUTE = 240;

const SAMPLE = [
  ["NVDA", ASSET_MAP],
  ["AAPL", ASSET_MAP],
  ["EUR/USD", FX_ASSET_MAP],
  [[...COMMODITY_ASSET_MAP.keys()][0], COMMODITY_ASSET_MAP],
] as const;

const SYMBOLS = SAMPLE.map(([symbol]) => symbol);
const volOf = (symbol: string): number =>
  SAMPLE.find(([s]) => s === symbol)?.[1].get(symbol)?.volatility ?? 0.02;

function step(symbols: readonly string[]): void {
  advanceRegime();
  refreshSectorShocks();
  for (const s of symbols) generatePrice(s);
}

function recordMinute(closes: Record<string, number[]>): void {
  for (const s of SYMBOLS) closes[s].push(marketData[s]);
}

// One trading day of ticks; returns each symbol's 1-minute closes, open first.
function simulateDay(seed: number): Record<string, number[]> {
  seedRng(seed);
  resetRegime();
  const closes = Object.fromEntries(SYMBOLS.map((s) => [s, [marketData[s]]]));
  for (let minute = 0; minute < TICKS_PER_DAY / TICKS_PER_MINUTE; minute++) {
    for (let tick = 0; tick < TICKS_PER_MINUTE; tick++) step(SYMBOLS);
    recordMinute(closes);
  }
  return closes;
}

function realisedDailyVol(closes: number[]): number {
  const returns = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  const mean = returns.reduce((a, r) => a + r, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance * returns.length);
}

const days = [11, 23].map(simulateDay);

test("one simulated day stays within a few daily volatilities of the open", () => {
  for (const closes of days) {
    for (const s of SYMBOLS) {
      const series = closes[s];
      const move = Math.abs(Math.log(series[series.length - 1] / series[0]));
      assert(move < 4 * volOf(s), `${s} moved ${(move * 100).toFixed(2)}% in a day`);
    }
  }
});

test("realised daily volatility matches each asset's seeded volatility", () => {
  for (const closes of days) {
    for (const s of SYMBOLS) {
      const ratio = realisedDailyVol(closes[s]) / volOf(s);
      assert(ratio > 0.7 && ratio < 1.3, `${s} realised/seeded vol ratio ${ratio.toFixed(2)}`);
    }
  }
});

test("a far-off anchor is approached over days, not minutes", () => {
  seedRng(5);
  resetRegime();
  const symbol = "NVDA";
  seedPrice(symbol, 100);
  setAnchorPrice(symbol, 175);
  for (let tick = 0; tick < TICKS_PER_DAY; tick++) step([symbol]);
  const move = Math.log(marketData[symbol] / 100);
  assert(move < 4 * volOf(symbol), `${symbol} climbed ${(move * 100).toFixed(2)}% in one day`);
  seedPrice(symbol, 100);
});

test("reversion per tick is capped by the asset's volatility", () => {
  const cap = (0.5 * 0.03) / TICKS_PER_DAY;
  assert(reversionPerTick(175, 100, 0.03) <= cap + 1e-15);
  assert(reversionPerTick(100, 175, 0.03) >= -cap - 1e-15);
  assert(reversionPerTick(100, 100, 0.03) === 0);
});
