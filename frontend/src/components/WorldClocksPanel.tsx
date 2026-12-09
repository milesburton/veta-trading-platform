import { useSignal } from "@preact/signals-react";
import {
  type CenterStatus,
  centerSession,
  FINANCIAL_CENTERS,
  formatCenterDate,
  formatCenterTime,
} from "@veta/frontend/domain/market/financialCenters";
import { useGetMarketCalendarQuery } from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import type { MarketClosure } from "@veta/frontend/types/marketCalendar.ts";
import { useEffect, useMemo } from "react";

const CALENDAR_POLL_MS = 15 * 60_000;

const STATUS_LABEL: Record<CenterStatus, string> = {
  open: "Open",
  closed: "Closed",
  lunch: "Lunch",
  holiday: "Holiday",
};

const STATUS_CLASS: Record<CenterStatus, string> = {
  open: "bg-emerald-900/40 text-emerald-400 border border-emerald-700/50",
  closed: "bg-panel/60 text-muted border border-divider/40",
  lunch:
    "bg-semantic-status-warning/6 text-semantic-status-warning border border-semantic-status-warning/30",
  holiday:
    "bg-semantic-status-warning/6 text-semantic-status-warning border border-semantic-status-warning/30",
};

export function WorldClocksPanel() {
  const now = useSignal(new Date());
  const signedIn = useAppSelector((s) => s.auth.user !== null);
  const { data: calendar } = useGetMarketCalendarQuery(undefined, {
    pollingInterval: CALENDAR_POLL_MS,
    skip: !signedIn,
  });
  const closuresByVenue = useMemo(
    () =>
      new Map<string, readonly MarketClosure[]>(
        (calendar?.venues ?? []).map((venue) => [venue.id, venue.closures])
      ),
    [calendar]
  );

  useEffect(() => {
    const id = setInterval(() => {
      now.value = new Date();
    }, 1000);
    return () => clearInterval(id);
  }, [now]);

  return (
    <div className="flex flex-col h-full bg-page text-default text-xs">
      <div className="px-4 py-2.5 border-b border-panel shrink-0">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide">
          World Clocks
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-auto px-4 py-3">
        <div className="grid grid-cols-1 gap-2">
          {FINANCIAL_CENTERS.map((center) => {
            const closures = center.venueId ? closuresByVenue.get(center.venueId) : undefined;
            const session = centerSession(center, now.value, closures);
            const note = session.note ?? (center.venueId ? undefined : "Holidays not tracked");
            return (
              <div
                key={center.id}
                data-testid={`clock-${center.id}`}
                className="flex items-center justify-between rounded border border-panel/60 bg-panel/20 px-3 py-2"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold text-secondary">{center.label}</span>
                  <span className="text-muted text-[10px]">
                    {formatCenterDate(center, now.value)}
                  </span>
                  {note && (
                    <span
                      data-testid={`clock-note-${center.id}`}
                      className="text-muted text-[10px]"
                    >
                      {note}
                    </span>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="tabular-nums text-sm font-semibold text-default">
                    {formatCenterTime(center, now.value)}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                      STATUS_CLASS[session.status]
                    }`}
                  >
                    {STATUS_LABEL[session.status]}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
