import { useGetSyntheticInstrumentsQuery } from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

const POLL_INTERVAL_MS = 60_000;

export function UniverseBadge() {
  const signedIn = useAppSelector((s) => s.auth.user !== null);
  const { data } = useGetSyntheticInstrumentsQuery(undefined, {
    pollingInterval: POLL_INTERVAL_MS,
    skip: !signedIn,
  });
  if (!data) return null;
  const enabled = data.enabled;
  return (
    <span
      data-testid="universe-badge"
      data-synthetic={enabled}
      title={
        enabled
          ? "Real + synthetic instruments available. Prices are always simulated."
          : "Real (curated) instruments only. Synthetic tickers are hidden."
      }
      className={`flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${
        enabled
          ? "bg-semantic-status-info/6 text-semantic-status-info border-semantic-status-info/30"
          : "bg-semantic-status-warning/6 text-semantic-status-warning border-semantic-status-warning/30"
      }`}
    >
      {enabled ? "Real + Synthetic" : "Real only"}
    </span>
  );
}
