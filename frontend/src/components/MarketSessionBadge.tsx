import { marketHoursModeDetail } from "@veta/frontend/domain/market/marketHoursMode.ts";
import { equitySession } from "@veta/frontend/domain/market/marketSessionSummary.ts";
import { useGetMarketHoursModeQuery } from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import type { MarketSessionKind } from "@veta/frontend/types/marketHours.ts";

const KIND_STYLES: Record<MarketSessionKind, string> = {
  regular:
    "bg-semantic-status-success/6 text-semantic-status-success border-semantic-status-success/30",
  "pre-market":
    "bg-semantic-status-info/6 text-semantic-status-info border-semantic-status-info/30",
  "after-hours":
    "bg-semantic-status-info/6 text-semantic-status-info border-semantic-status-info/30",
  "pre-open": "bg-semantic-status-info/6 text-semantic-status-info border-semantic-status-info/30",
  halted:
    "bg-semantic-status-warning/6 text-semantic-status-warning border-semantic-status-warning/30",
  closed: "bg-page/60 text-label border-panel",
};

const POLL_INTERVAL_MS = 60_000;

export function MarketSessionBadge() {
  const signedIn = useAppSelector((s) => s.auth.user !== null);
  const { data } = useGetMarketHoursModeQuery(undefined, {
    pollingInterval: POLL_INTERVAL_MS,
    skip: !signedIn,
  });
  if (!data) return null;
  const session = equitySession(data);
  const label = session.simTicking ? `${session.label} · sim ticking` : session.label;
  const title = [
    `US equities: ${session.label.toLowerCase()}.`,
    ...(session.simTicking ? ["Simulated prices keep ticking outside the real session."] : []),
    "",
    ...marketHoursModeDetail(data),
  ].join("\n");
  return (
    <span
      data-testid="market-session-badge"
      data-session={session.kind}
      title={title}
      className={`flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${KIND_STYLES[session.kind]}`}
    >
      {label}
    </span>
  );
}
