import {
  closureDays,
  closureHeadline,
  venuesRunningOut,
} from "@veta/frontend/domain/market/marketCalendar.ts";
import type { VenueCalendar } from "@veta/frontend/types/marketCalendar.ts";
import { describe, expect, it } from "vite-plus/test";

function venue(overrides: Partial<VenueCalendar>): VenueCalendar {
  return {
    id: "XNAS",
    label: "US equities",
    timezone: "America/New_York",
    today: "2026-12-21",
    coveredThrough: "2027-12-31",
    closures: [],
    ...overrides,
  };
}

const us = venue({
  closures: [
    { date: "2026-12-24", name: "Christmas Eve", closesAt: "13:00" },
    { date: "2026-12-25", name: "Christmas Day" },
    { date: "2027-01-01", name: "New Year's Day" },
  ],
});
const xetra = venue({
  id: "XETR",
  label: "Frankfurt",
  closures: [{ date: "2026-12-24", name: "Christmas Eve" }],
});

describe("closureDays", () => {
  it("groups venues by date in order and limits the look-ahead", () => {
    const days = closureDays({ venues: [us, xetra] }, 7);
    expect(days.map((d) => [d.date, d.daysAway, d.closures.length])).toEqual([
      ["2026-12-24", 3, 2],
      ["2026-12-25", 4, 1],
    ]);
  });
});

describe("closureHeadline", () => {
  it("names the holiday date when any market is closed", () => {
    const [first] = closureDays({ venues: [us, xetra] });
    expect(closureHeadline(first)).toBe("Holiday 24 Dec");
  });

  it("says today on the day itself", () => {
    const [first] = closureDays({ venues: [{ ...xetra, today: "2026-12-24" }] });
    expect(closureHeadline(first)).toBe("Holiday today");
  });
});

describe("venuesRunningOut", () => {
  it("flags a venue whose holiday data ends within 45 days", () => {
    const ending = venue({ id: "XLON", coveredThrough: "2026-12-31" });
    expect(venuesRunningOut({ venues: [us, ending] }).map((v) => v.id)).toEqual(["XLON"]);
  });
});
