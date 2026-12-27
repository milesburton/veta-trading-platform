import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  createMarketGate,
  MAX_PAUSE_MS,
  msUntilDeskOpens,
} from "../synthetic-trader/market-gate.ts";

const HOUR = 60 * 60_000;
// Open 09:00-17:00 UTC every day.
const nineToFive = (_desk: string | undefined, now: Date) => {
  const h = now.getUTCHours();
  return h >= 9 && h < 17;
};

test("[synthetic-trader-market-gate] open desk needs no pause", () => {
  assertEquals(msUntilDeskOpens("x", new Date("2026-12-28T10:00:00Z"), nineToFive), 0);
  const gate = createMarketGate({ desk: "x", isOpen: nineToFive });
  assertEquals(gate.check(new Date("2026-12-28T10:00:00Z")), 0);
  assertEquals(gate.paused, false);
});

test("[synthetic-trader-market-gate] finds the next open to within five minutes", () => {
  assertEquals(msUntilDeskOpens("x", new Date("2026-12-28T08:00:00Z"), nineToFive), HOUR);
  assertEquals(msUntilDeskOpens("x", new Date("2026-12-28T08:57:00Z"), nineToFive), 5 * 60_000);
});

test("[synthetic-trader-market-gate] sleeps until the open, at most an hour at a time", () => {
  const gate = createMarketGate({ desk: "x", isOpen: nineToFive });
  assertEquals(gate.check(new Date("2026-12-28T08:30:00Z")), 30 * 60_000);
  assertEquals(gate.check(new Date("2026-12-28T18:00:00Z")), MAX_PAUSE_MS);
  assertEquals(gate.paused, true);
});

test("[synthetic-trader-market-gate] calls onResume once when the desk reopens", () => {
  let resumed = 0;
  const gate = createMarketGate({ desk: "x", isOpen: nineToFive, onResume: () => resumed++ });
  gate.check(new Date("2026-12-28T07:00:00Z"));
  gate.check(new Date("2026-12-28T08:00:00Z"));
  gate.check(new Date("2026-12-28T09:00:00Z"));
  gate.check(new Date("2026-12-28T10:00:00Z"));
  assertEquals(resumed, 1);
  assertEquals(gate.paused, false);
});

test("[synthetic-trader-market-gate] ignoreHours keeps trading around the clock", () => {
  const gate = createMarketGate({ desk: "x", isOpen: nineToFive, ignoreHours: true });
  assertEquals(gate.check(new Date("2026-12-27T03:00:00Z")), 0);
});

test("[synthetic-trader-market-gate] real calendar: equity desk pauses at the weekend", () => {
  const gate = createMarketGate({ desk: "equity" });
  const pause = gate.check(new Date("2026-12-27T17:00:00Z")); // Sunday
  assert(pause > 0 && pause <= MAX_PAUSE_MS);
  assertEquals(gate.check(new Date("2026-12-29T16:00:00Z")), 0); // Tuesday 11:00 ET
});
