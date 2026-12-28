import { useSignal } from "@preact/signals-react";
import {
  closureDays,
  closureStatus,
  formatClosureDate,
  venuesRunningOut,
  WARNING_DAYS,
} from "@veta/frontend/domain/market/marketCalendar.ts";
import { useGetMarketCalendarQuery } from "@veta/frontend/store/gatewayApi.ts";

const ALL_VENUES = "all";

// Scrollable region must be keyboard reachable (WCAG 2.1.1).
const SCROLL_REGION_TAB_INDEX = 0;

export function MarketCalendarPanel() {
  const venueId = useSignal(ALL_VENUES);
  const { data, isError } = useGetMarketCalendarQuery();

  if (!data) {
    return (
      <div className="flex h-full items-center justify-center bg-page text-xs text-muted">
        {isError ? "Market calendar unavailable" : "Loading market calendar"}
      </div>
    );
  }

  const venues = data.venues.filter((v) => venueId.value === ALL_VENUES || v.id === venueId.value);
  const days = closureDays({ venues });
  const runningOut = venuesRunningOut({ venues });

  return (
    <div
      data-testid="market-calendar-panel"
      className="flex flex-col h-full bg-page text-default text-xs"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-panel shrink-0">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide">
          Market holidays
        </span>
        <select
          aria-label="Market"
          value={venueId.value}
          onChange={(e) => {
            venueId.value = e.target.value;
          }}
          className="rounded border border-panel bg-surface px-2 py-1 text-xs text-default"
        >
          <option value={ALL_VENUES}>All markets</option>
          {data.venues.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      {runningOut.length > 0 && (
        <div
          role="alert"
          className="px-4 py-2 border-b border-panel text-semantic-status-warning shrink-0"
        >
          Holiday dates run out soon for {runningOut.map((v) => v.label).join(", ")}. Later holidays
          will be treated as trading days.
        </div>
      )}
      <section
        aria-label="Upcoming market holidays"
        tabIndex={SCROLL_REGION_TAB_INDEX}
        className="flex-1 min-h-0 overflow-auto px-4 py-3"
      >
        {days.length === 0 && <p className="text-muted">No upcoming holidays listed.</p>}
        <ul className="flex flex-col gap-3">
          {days.map((day) => (
            <li key={day.date} data-testid={`closure-${day.date}`}>
              <div className="flex items-baseline gap-2 pb-1">
                <span
                  className={`font-semibold tabular-nums ${day.daysAway <= WARNING_DAYS ? "text-semantic-status-warning" : "text-secondary"}`}
                >
                  {formatClosureDate(day.date)}
                </span>
                <span className="text-[10px] text-muted">
                  {day.daysAway === 0
                    ? "today"
                    : `in ${day.daysAway} ${day.daysAway === 1 ? "day" : "days"}`}
                </span>
              </div>
              {day.closures.map((c) => (
                <div
                  key={c.venueId}
                  className="grid grid-cols-[1fr_1fr_9rem] gap-3 border-t border-panel/60 py-1"
                >
                  <span className="text-default">{c.venueLabel}</span>
                  <span className="text-label">{c.name}</span>
                  <span className="text-right tabular-nums text-label">{closureStatus(c)}</span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      </section>
      <div className="px-4 py-2 border-t border-panel text-[10px] text-muted shrink-0">
        Early closing times are local to each market. FX has no holiday closures.
      </div>
    </div>
  );
}
