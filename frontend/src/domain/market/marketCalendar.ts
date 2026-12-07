import type {
  ClosureDay,
  MarketCalendar,
  VenueCalendar,
  VenueClosure,
} from "@veta/frontend/types/marketCalendar.ts";

export const WARNING_DAYS = 7;
export const COVERAGE_WARNING_DAYS = 45;

const DAY_MS = 86_400_000;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function formatClosureDate(date: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(date))
    .replace(",", "");
}

export function closureStatus(closure: Pick<VenueClosure, "closesAt">): string {
  return closure.closesAt ? `Closes early ${closure.closesAt}` : "Closed";
}

export function closureDays(calendar: MarketCalendar, withinDays = Infinity): ClosureDay[] {
  const closures = calendar.venues.flatMap((venue) =>
    venue.closures.map((closure): VenueClosure => ({
      ...closure,
      venueId: venue.id,
      venueLabel: venue.label,
      daysAway: daysBetween(venue.today, closure.date),
    }))
  );
  const byDate = new Map<string, VenueClosure[]>();
  for (const closure of closures) {
    if (closure.daysAway < 0 || closure.daysAway > withinDays) continue;
    byDate.set(closure.date, [...(byDate.get(closure.date) ?? []), closure]);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => ({
      date,
      daysAway: Math.min(...entries.map((c) => c.daysAway)),
      closures: entries,
    }));
}

export function venuesRunningOut(calendar: MarketCalendar): VenueCalendar[] {
  return calendar.venues.filter(
    (venue) => daysBetween(venue.today, venue.coveredThrough) <= COVERAGE_WARNING_DAYS
  );
}

export function closureHeadline(day: ClosureDay): string {
  const kind = day.closures.every((c) => c.closesAt) ? "Early close" : "Holiday";
  const [, dayOfMonth, month] = formatClosureDate(day.date).split(" ");
  return `${kind} ${day.daysAway === 0 ? "today" : `${dayOfMonth} ${month}`}`;
}
