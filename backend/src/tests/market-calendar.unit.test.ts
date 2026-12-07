import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  CALENDAR_VENUES,
  COMMODITY_CALENDAR,
  SIFMA_BOND_CALENDAR,
  US_EQUITY_CALENDAR,
} from "../lib/market-calendars.ts";
import { resolveCurrentSession } from "../lib/trading-calendar.ts";
import { buildMarketCalendarPayload } from "../market-sim/market-calendar.ts";

const isOpen = (calendar: typeof US_EQUITY_CALENDAR, at: string) =>
  resolveCurrentSession(calendar, new Date(at)).allowsOrderEntry;

test("every venue lists weekday closures in date order for 2026 and 2027", () => {
  for (const { label, calendar } of CALENDAR_VENUES) {
    const dates = (calendar.closures ?? []).map((c) => c.date);
    assertEquals(dates, [...new Set(dates)].sort(), label);
    for (const year of ["2026", "2027"]) {
      assert(dates.includes(`${year}-01-01`), `${label} has no New Year's Day ${year}`);
    }
    for (const date of dates) {
      const day = new Date(`${date}T12:00:00Z`).getUTCDay();
      assert(day !== 0 && day !== 6, `${label} lists a weekend date: ${date}`);
    }
  }
});

test("US equities are closed on 2027 holidays and open the next session", () => {
  assertEquals(isOpen(US_EQUITY_CALENDAR, "2027-01-01T16:00:00Z"), false);
  assertEquals(isOpen(US_EQUITY_CALENDAR, "2027-06-18T16:00:00Z"), false);
  assertEquals(isOpen(US_EQUITY_CALENDAR, "2027-01-04T16:00:00Z"), true);
});

test("early closes end the session at the published local time", () => {
  assertEquals(isOpen(US_EQUITY_CALENDAR, "2026-12-24T17:59:00Z"), true);
  assertEquals(isOpen(US_EQUITY_CALENDAR, "2026-12-24T18:00:00Z"), false);
  assertEquals(isOpen(SIFMA_BOND_CALENDAR, "2026-12-24T18:59:00Z"), true);
  assertEquals(isOpen(SIFMA_BOND_CALENDAR, "2026-12-24T19:00:00Z"), false);
});

test("a commodity holiday halt reopens the same evening for the next trade date", () => {
  assertEquals(isOpen(COMMODITY_CALENDAR, "2027-01-18T19:29:00Z"), true);
  assertEquals(isOpen(COMMODITY_CALENDAR, "2027-01-18T19:30:00Z"), false);
  assertEquals(isOpen(COMMODITY_CALENDAR, "2027-01-18T23:30:00Z"), true);
});

test("the calendar payload keeps today's closure, drops past ones and states its coverage", () => {
  const { venues } = buildMarketCalendarPayload(new Date("2026-12-25T15:00:00Z"));
  const us = venues.find((v) => v.id === "XNAS");
  assert(us);
  assertEquals(us.today, "2026-12-25");
  assertEquals(us.coveredThrough, "2027-12-31");
  assertEquals(us.closures[0], { date: "2026-12-25", name: "Christmas Day" });
});
