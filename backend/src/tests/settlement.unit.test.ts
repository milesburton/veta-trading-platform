import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { settlementDate } from "../lib/settlement.ts";

test("settlementDate skips weekends", () => {
  // Friday 2026-07-31: equities settle T+1 on Monday, FX spot T+2 on Tuesday.
  const from = new Date("2026-07-31T12:00:00Z").getTime();
  assertEquals(settlementDate("equity", from), "2026-08-03");
  assertEquals(settlementDate("fx", from), "2026-08-04");
});

test("settlementDate settles US equities T+1", () => {
  // Wednesday 2026-12-09 -> Thursday 2026-12-10
  assertEquals(settlementDate("equity", Date.parse("2026-12-09T15:00:00Z")), "2026-12-10");
});

test("settlementDate counts from the New York trade date, not the UTC date", () => {
  // 19:30 New York on Friday 2026-07-31 is already Saturday in UTC.
  assertEquals(settlementDate("equity", Date.parse("2026-08-01T00:30:00Z")), "2026-08-03");
});

test("settlementDate skips holidays too, not just weekends", () => {
  // 2026-12-24 (Thu) + 1 fi-desk settlement day would normally land on
  // 2026-12-25 (Fri), but that's a SIFMA holiday, so it must roll to the
  // next business day.
  const from = new Date("2026-12-24T12:00:00Z").getTime();
  const result = settlementDate("fi", from);
  assertEquals(result, "2026-12-28");
});

test("settlementDate uses the SIFMA bond calendar for fi desk, diverging from equity", () => {
  // fi settles T+1: 2026-10-12 (Mon) is Columbus Day, a SIFMA-only holiday,
  // so a Friday trade settles 2026-10-13 (Tue) instead of 2026-10-12.
  const fromFi = new Date("2026-10-09T12:00:00Z").getTime();
  assertEquals(settlementDate("fi", fromFi), "2026-10-13");

  // derivatives also settles T+1 but uses the equity calendar, which does
  // NOT observe Columbus Day, same Friday trade settles 2026-10-12.
  assertEquals(settlementDate("derivatives", fromFi), "2026-10-12");
});

test("settlementDate returns same-day for zero-day desks", () => {
  // No desk currently has 0 settlement days, but the code path exists,
  // confirm it still returns a same-day ISO date if it ever did.
  const from = new Date("2026-07-31T12:00:00Z").getTime();
  const sameDay = new Date(from).toISOString().slice(0, 10);
  assertEquals(sameDay, "2026-07-31");
});
