import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { isDeskOpen } from "../synthetic-trader/desk-calendar.ts";

test("[synthetic-trader-desk-calendar] equity desk is open during regular US session", () => {
  assertEquals(isDeskOpen("equity", new Date("2026-07-29T14:00:00Z")), true);
});

test("[synthetic-trader-desk-calendar] equity desk is closed on a weekend", () => {
  assertEquals(isDeskOpen("equity", new Date("2026-08-01T15:00:00Z")), false);
});

test("[synthetic-trader-desk-calendar] fx desk is NOT gated by the US equity calendar (regression)", () => {
  // 2026-07-29T07:00:00Z = 03:00 ET, before the 04:00 pre-market window → equity closed;
  // FX is squarely inside its Sun22:00-Fri22:00 UTC continuous week.
  const beforeEquityPreMarket = new Date("2026-07-29T07:00:00Z");
  assertEquals(
    isDeskOpen("equity", beforeEquityPreMarket),
    false,
    "equity desk should be closed before pre-market, sanity-checking the test setup"
  );
  const midweek = new Date("2026-07-29T12:00:00Z");
  assert(isDeskOpen("fx", midweek), "fx desk should not be gated by the US equity calendar");
});

test("[synthetic-trader-desk-calendar] commodities desk is halted during the daily maintenance window", () => {
  assertEquals(isDeskOpen("commodities", new Date("2026-07-29T21:30:00Z")), false);
});

test("[synthetic-trader-desk-calendar] fi desk follows the SIFMA bond calendar", () => {
  assertEquals(isDeskOpen("fi", new Date("2026-07-29T14:00:00Z")), true);
  assertEquals(isDeskOpen("fi", new Date("2026-08-01T15:00:00Z")), false);
});

test("[synthetic-trader-desk-calendar] derivatives desk falls back to the underlying equity calendar", () => {
  assertEquals(isDeskOpen("derivatives", new Date("2026-07-29T14:00:00Z")), true);
  assertEquals(isDeskOpen("derivatives", new Date("2026-08-01T15:00:00Z")), false);
});

test("[synthetic-trader-desk-calendar] unknown desk falls back to the US equity calendar", () => {
  assertEquals(isDeskOpen(undefined, new Date("2026-08-01T15:00:00Z")), false);
});
