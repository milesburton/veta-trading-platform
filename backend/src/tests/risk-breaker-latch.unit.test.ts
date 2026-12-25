// fallow-ignore-file unused-file
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  clearLatches,
  moveRearmed,
  pnlRearmed,
  REARM_FRACTION,
} from "../risk-engine/breaker-latch.ts";

test("[breaker-latch] a move re-arms only back inside 80% of the halt limit", () => {
  assertEquals(REARM_FRACTION, 0.8);
  assert(moveRearmed(7.9, 10));
  assert(!moveRearmed(8, 10));
  assert(!moveRearmed(12, 10));
});

test("[breaker-latch] a loss re-arms only once P&L recovers above 80% of the limit", () => {
  assert(pnlRearmed(-39_999, -50_000));
  assert(!pnlRearmed(-40_000, -50_000));
  assert(!pnlRearmed(-50_500, -50_000));
});

test("[breaker-latch] clearLatches drops one breaker type only", () => {
  const latched = new Set(["user-pnl:u-1", "user-pnl:u-2", "market-move:AAPL"]);
  clearLatches(latched, "user-pnl");
  assertEquals([...latched], ["market-move:AAPL"]);
});
