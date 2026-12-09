import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { DailyBudget } from "../synthetic-trader/daily-budget.ts";

const DAY = "2026-12-09";

test("[synthetic-trader-budget] working orders reserve their value against the cap", () => {
  const budget = new DailyBudget(1_000, DAY);
  assert(budget.tryReserve(DAY, "a", 6, 100));
  assertEquals(budget.tryReserve(DAY, "b", 5, 100), false);
  assert(budget.tryReserve(DAY, "c", 4, 100));
  assertEquals(budget.used(DAY), 1_000);
});

test("[synthetic-trader-budget] an expired order gives its unfilled value back", () => {
  const budget = new DailyBudget(1_000, DAY);
  budget.tryReserve(DAY, "a", 10, 100);
  budget.recordFill(DAY, "a", 3, 101);
  budget.release("a");
  assertEquals(budget.snapshot(DAY), { filledNotional: 303, reservedNotional: 0 });
  assert(budget.tryReserve(DAY, "b", 6, 100));
});

test("[synthetic-trader-budget] fills move value from reserved to filled at the fill price", () => {
  const budget = new DailyBudget(10_000, DAY);
  budget.tryReserve(DAY, "a", 10, 100);
  budget.recordFill(DAY, "a", 4, 99);
  assertEquals(budget.snapshot(DAY), { filledNotional: 396, reservedNotional: 600 });
  budget.recordFill(DAY, "a", 20, 99);
  assertEquals(budget.snapshot(DAY).reservedNotional, 0);
});

test("[synthetic-trader-budget] fills for unknown orders still count", () => {
  const budget = new DailyBudget(1_000, DAY);
  budget.recordFill(DAY, null, 5, 100);
  budget.release(undefined);
  assertEquals(budget.used(DAY), 500);
});

test("[synthetic-trader-budget] a new day starts from zero", () => {
  const budget = new DailyBudget(1_000, DAY);
  budget.tryReserve(DAY, "a", 10, 100);
  assertEquals(budget.used(DAY), 1_000);
  assertEquals(budget.used("2026-12-10"), 0);
  assert(budget.tryReserve("2026-12-10", "b", 10, 100));
});

test("[synthetic-trader-budget] orders without an id each keep their own reservation", () => {
  const budget = new DailyBudget(1_000, DAY);
  assert(budget.tryReserve(DAY, undefined, 4, 100));
  assert(budget.tryReserve(DAY, undefined, 4, 100));
  assertEquals(budget.tryReserve(DAY, undefined, 4, 100), false);
});
