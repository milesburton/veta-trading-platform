import { CALENDAR_VENUES } from "#veta/market-calendars";
import { type MarketClosure, resolveTradeDate } from "#veta/trading-calendar";

export interface VenueCalendar {
  id: string;
  label: string;
  timezone: string;
  today: string;
  coveredThrough: string;
  closures: readonly MarketClosure[];
}

export function buildMarketCalendarPayload(now = new Date()): { venues: VenueCalendar[] } {
  return {
    venues: CALENDAR_VENUES.map(({ label, calendar }) => {
      const closures = calendar.closures ?? [];
      const today = resolveTradeDate(calendar, now).dateStr;
      const lastYear = closures.at(-1)?.date.slice(0, 4) ?? "1970";
      return {
        id: calendar.exchangeMic,
        label,
        timezone: calendar.timezone,
        today,
        coveredThrough: `${lastYear}-12-31`,
        closures: closures.filter((c) => c.date >= today),
      };
    }),
  };
}
