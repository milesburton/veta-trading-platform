import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  calendarForOrder,
  COMMODITY_CALENDAR,
  FX_CALENDAR,
  FX_REDUCED_LIQUIDITY_DATES,
  SIFMA_BOND_CALENDAR,
  US_EQUITY_CALENDAR,
  XTKS_CALENDAR,
} from "../lib/market-calendars.ts";
import {
  buildSessionSchedule,
  isEarlyClose,
  isHoliday,
  resolveCurrentSession,
  resolvePhaseFromMinute,
  totalTradingMinutes,
} from "../lib/trading-calendar.ts";

test("buildSessionSchedule produces 5 contiguous phases starting at minute 0", () => {
  const schedule = buildSessionSchedule(US_EQUITY_CALENDAR);
  assertEquals(schedule.length, 5);
  assertEquals(
    schedule.map((s) => s.phase),
    ["PRE_OPEN", "OPENING_AUCTION", "CONTINUOUS", "CLOSING_AUCTION", "CLOSED"]
  );
  assertEquals(schedule[0].startMinute, 0);
  for (let i = 1; i < schedule.length; i++) {
    assertEquals(schedule[i].startMinute, schedule[i - 1].endMinute);
  }
});

test("early close shortens the continuous phase", () => {
  const normal = buildSessionSchedule(US_EQUITY_CALENDAR);
  const early = buildSessionSchedule(US_EQUITY_CALENDAR, "2026-11-27");
  const normalContinuous = normal.find((s) => s.phase === "CONTINUOUS");
  const earlyContinuous = early.find((s) => s.phase === "CONTINUOUS");
  assert(normalContinuous && earlyContinuous);
  assert(
    earlyContinuous.endMinute - earlyContinuous.startMinute <
      normalContinuous.endMinute - normalContinuous.startMinute
  );
});

test("resolvePhaseFromMinute resolves each phase boundary correctly", () => {
  const schedule = buildSessionSchedule(US_EQUITY_CALENDAR);
  const cases: [number, string][] = [
    [0, "PRE_OPEN"],
    [4, "PRE_OPEN"],
    [5, "OPENING_AUCTION"],
    [9, "OPENING_AUCTION"],
    [10, "CONTINUOUS"],
    [379, "CONTINUOUS"],
    [380, "CLOSING_AUCTION"],
    [384, "CLOSING_AUCTION"],
    [385, "CLOSED"],
    [999, "CLOSED"],
  ];
  for (const [minute, expected] of cases) {
    assertEquals(resolvePhaseFromMinute(schedule, minute), expected);
  }
});

test("isHoliday and isEarlyClose", () => {
  assertEquals(isHoliday(US_EQUITY_CALENDAR, "2026-01-01"), true);
  assertEquals(isHoliday(US_EQUITY_CALENDAR, "2026-03-30"), false);
  assertEquals(isEarlyClose(US_EQUITY_CALENDAR, "2026-11-27"), true);
  assertEquals(isEarlyClose(US_EQUITY_CALENDAR, "2026-12-25"), false);
});

test("totalTradingMinutes: normal vs early-close day", () => {
  assertEquals(totalTradingMinutes(US_EQUITY_CALENDAR), 390);
  assert(totalTradingMinutes(US_EQUITY_CALENDAR, "2026-11-27") < 390);
});

test("dailyBreaks: commodity market halts during its daily maintenance window", () => {
  const schedule = buildSessionSchedule(COMMODITY_CALENDAR);
  // 16:00-17:00 CT break is minutes 1380-1439 relative to the 17:00 CT open
  assertEquals(resolvePhaseFromMinute(schedule, 1400, COMMODITY_CALENDAR.dailyBreaks), "HALTED");
  assertEquals(resolvePhaseFromMinute(schedule, 700, COMMODITY_CALENDAR.dailyBreaks), "CONTINUOUS");
});

test("dailyBreaks: Tokyo lunch break halts trading between morning and afternoon sessions", () => {
  const schedule = buildSessionSchedule(XTKS_CALENDAR);
  // 11:30-12:30 JST lunch is minutes 150-210 relative to the 09:00 open
  assertEquals(resolvePhaseFromMinute(schedule, 180, XTKS_CALENDAR.dailyBreaks), "HALTED");
  assertEquals(resolvePhaseFromMinute(schedule, 60, XTKS_CALENDAR.dailyBreaks), "CONTINUOUS");
  assertEquals(resolvePhaseFromMinute(schedule, 300, XTKS_CALENDAR.dailyBreaks), "CONTINUOUS");
  // 15:15 JST: still open since the close moved to 15:30
  assertEquals(resolvePhaseFromMinute(schedule, 375, XTKS_CALENDAR.dailyBreaks), "CONTINUOUS");
  assert(resolvePhaseFromMinute(schedule, 395, XTKS_CALENDAR.dailyBreaks) !== "CONTINUOUS");
});

test("dailyBreaks: a calendar with no breaks resolves normally (degenerate/absent case)", () => {
  const schedule = buildSessionSchedule(US_EQUITY_CALENDAR);
  assertEquals(resolvePhaseFromMinute(schedule, 200, US_EQUITY_CALENDAR.dailyBreaks), "CONTINUOUS");
});

test("SIFMA bond calendar diverges from the equity calendar on Columbus Day and Veterans Day", () => {
  assertEquals(isHoliday(SIFMA_BOND_CALENDAR, "2026-10-12"), true); // Columbus Day
  assertEquals(isHoliday(SIFMA_BOND_CALENDAR, "2026-11-11"), true); // Veterans Day
  assertEquals(isHoliday(US_EQUITY_CALENDAR, "2026-10-12"), false);
  assertEquals(isHoliday(US_EQUITY_CALENDAR, "2026-11-11"), false);
});

test("FX reduced-liquidity dates are not modeled as calendar holidays", () => {
  // These dates must NOT reject order entry, only flag reduced liquidity.
  assertEquals(isHoliday(FX_CALENDAR, "2026-12-25"), false);
  assert(FX_REDUCED_LIQUIDITY_DATES.has("2026-12-25"));
});

test("calendarForOrder resolves by assetClass before falling back to exchange", () => {
  assertEquals(calendarForOrder({ assetClass: "fx" }).exchangeMic, "FX");
  assertEquals(calendarForOrder({ assetClass: "bond" }).exchangeMic, "SIFMA");
  assertEquals(calendarForOrder({ assetClass: "commodity" }).exchangeMic, "XCME");
  assertEquals(calendarForOrder({ exchange: "XLON" }).exchangeMic, "XLON");
  assertEquals(calendarForOrder({ exchange: "XTKS" }).exchangeMic, "XTKS");
  // Options are gated by the underlying equity's calendar, no distinct
  // derivatives calendar, so an unmatched/equity request falls back to US.
  assertEquals(calendarForOrder({ instrumentType: "option" }).exchangeMic, "XNAS");
  assertEquals(calendarForOrder({}).exchangeMic, "XNAS");
});

test("resolveCurrentSession allows order entry during the US equity regular session", () => {
  const session = resolveCurrentSession(US_EQUITY_CALENDAR, new Date("2026-07-29T14:00:00Z"));
  assertEquals(session.allowsOrderEntry, true);
});

test("resolveCurrentSession rejects order entry before pre-market and on weekends", () => {
  // 2026-07-29T07:00:00Z = 03:00 ET, before pre-market begins at 04:00 ET
  const beforePreMarket = resolveCurrentSession(
    US_EQUITY_CALENDAR,
    new Date("2026-07-29T07:00:00Z")
  );
  assertEquals(beforePreMarket.allowsOrderEntry, false);
  const weekend = resolveCurrentSession(US_EQUITY_CALENDAR, new Date("2026-08-01T15:00:00Z"));
  assertEquals(weekend.allowsOrderEntry, false);
});

test("resolveCurrentSession follows the FX calendar's continuous week, not equity hours", () => {
  // 07:00 UTC = 03:00 ET, before US equity pre-market begins — truly closed
  const beforePreMarket = new Date("2026-07-29T07:00:00Z");
  assertEquals(resolveCurrentSession(US_EQUITY_CALENDAR, beforePreMarket).allowsOrderEntry, false);
  // FX is open at any time midweek
  const midweek = new Date("2026-07-29T12:00:00Z");
  assertEquals(resolveCurrentSession(FX_CALENDAR, midweek).allowsOrderEntry, true);
});

test("resolveCurrentSession closes CME Globex from Friday's daily break until Sunday's open", () => {
  const open = (iso: string) =>
    resolveCurrentSession(COMMODITY_CALENDAR, new Date(iso)).allowsOrderEntry;
  assertEquals(open("2026-10-09T20:00:00Z"), true);
  assertEquals(open("2026-10-09T21:30:00Z"), false);
  assertEquals(open("2026-10-10T04:30:00Z"), false);
  assertEquals(open("2026-10-11T12:00:00Z"), false);
  assertEquals(open("2026-10-11T23:30:00Z"), true);
  assertEquals(open("2026-10-14T12:00:00Z"), true);
});

test("resolveCurrentSession runs FX from Sunday 22:00 UTC to Friday 22:00 UTC", () => {
  const open = (iso: string) => resolveCurrentSession(FX_CALENDAR, new Date(iso)).allowsOrderEntry;
  assertEquals(open("2026-10-09T21:30:00Z"), true);
  assertEquals(open("2026-10-09T22:30:00Z"), false);
  assertEquals(open("2026-10-10T12:00:00Z"), false);
  assertEquals(open("2026-10-11T21:30:00Z"), false);
  assertEquals(open("2026-10-11T22:30:00Z"), true);
});

const usEquityPhaseAt = (iso: string) =>
  resolveCurrentSession(US_EQUITY_CALENDAR, new Date(iso)).phase;

test("extended hours: US equity pre-market runs 04:00 to the open", () => {
  assertEquals(usEquityPhaseAt("2026-07-29T07:59:00Z"), "CLOSED");
  assertEquals(usEquityPhaseAt("2026-07-29T08:00:00Z"), "PRE_MARKET");
  assertEquals(usEquityPhaseAt("2026-07-29T13:29:00Z"), "PRE_MARKET");
  assertEquals(usEquityPhaseAt("2026-07-29T13:30:00Z"), "PRE_OPEN");
});

test("extended hours: US equity after hours runs four hours from the close", () => {
  assertEquals(usEquityPhaseAt("2026-07-29T19:59:00Z"), "CLOSED");
  assertEquals(usEquityPhaseAt("2026-07-29T20:00:00Z"), "AFTER_HOURS");
  assertEquals(usEquityPhaseAt("2026-07-29T23:59:00Z"), "AFTER_HOURS");
  assertEquals(usEquityPhaseAt("2026-07-30T00:00:00Z"), "CLOSED");
});

test("extended hours: after hours follows an early close", () => {
  assertEquals(usEquityPhaseAt("2026-11-27T19:00:00Z"), "AFTER_HOURS");
});

test("extended hours: weekends and holidays stay closed", () => {
  assertEquals(usEquityPhaseAt("2026-08-01T12:00:00Z"), "CLOSED");
  assertEquals(usEquityPhaseAt("2026-07-03T12:00:00Z"), "CLOSED");
});

test("extended hours: phases allow limit-only order entry", () => {
  const session = resolveCurrentSession(US_EQUITY_CALENDAR, new Date("2026-07-29T21:00:00Z"));
  assertEquals(session.phaseLabel, "After Hours");
  assertEquals(session.allowsOrderEntry, true);
  assertEquals(session.supportedStrategies, ["LIMIT"]);
  assertEquals(session.allowsAmend, false);
  assertEquals(session.allowsCancel, true);
  const preMarket = resolveCurrentSession(US_EQUITY_CALENDAR, new Date("2026-07-29T09:00:00Z"));
  assertEquals(preMarket.phaseLabel, "Pre-Market");
  assertEquals(preMarket.allowsOrderEntry, true);
  assertEquals(preMarket.supportedStrategies, ["LIMIT"]);
});

test("extended hours: calendars without extended hours stay closed", () => {
  const session = resolveCurrentSession(SIFMA_BOND_CALENDAR, new Date("2026-07-29T23:00:00Z"));
  assertEquals(session.phase, "CLOSED");
});
