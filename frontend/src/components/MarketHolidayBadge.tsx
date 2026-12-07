import {
  closureDays,
  closureHeadline,
  closureStatus,
  formatClosureDate,
  venuesRunningOut,
  WARNING_DAYS,
} from "@veta/frontend/domain/market/marketCalendar.ts";
import { useGetMarketCalendarQuery } from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

const POLL_INTERVAL_MS = 15 * 60_000;

export function MarketHolidayBadge() {
  const signedIn = useAppSelector((s) => s.auth.user !== null);
  const { data } = useGetMarketCalendarQuery(undefined, {
    pollingInterval: POLL_INTERVAL_MS,
    skip: !signedIn,
  });
  if (!data) return null;
  const days = closureDays(data, WARNING_DAYS);
  const runningOut = venuesRunningOut(data);
  if (days.length === 0 && runningOut.length === 0) return null;
  const label = days.length > 0 ? closureHeadline(days[0]) : "Holiday dates running out";
  const title = [
    ...days.flatMap((day) => [
      formatClosureDate(day.date),
      ...day.closures.map((c) => `  ${c.venueLabel}: ${closureStatus(c)} (${c.name})`),
    ]),
    ...runningOut.map(
      (v) => `${v.label}: no holiday dates after ${formatClosureDate(v.coveredThrough)}`
    ),
  ].join("\n");
  return (
    <span
      data-testid="market-holiday-badge"
      title={title}
      className="flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 bg-semantic-status-warning/6 text-semantic-status-warning border-semantic-status-warning/30"
    >
      {label}
    </span>
  );
}
