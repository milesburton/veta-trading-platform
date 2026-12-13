import { useGetSignalsQuery } from "@veta/frontend/store/marketDataApi.ts";

interface SignalIndicatorProps {
  symbol: string;
  className?: string;
}

/**
 * Shows a small dot when there are real-world signals for the given symbol.
 * Does not auto-fetch when symbol is empty; uses a 5-minute poll interval.
 */
export function SignalIndicator({ symbol, className = "" }: SignalIndicatorProps) {
  const { data: signals } = useGetSignalsQuery(
    { symbol, limit: 1 },
    { skip: !symbol, pollingInterval: 5 * 60_000 }
  );

  if (!signals || signals.length === 0) return null;

  const categories = [...new Set(signals.map((s) => s.category))];
  const label = categories.length === 1 ? categories[0] : `${categories.length} event types`;

  return (
    <span
      title={`Real-world signals: ${label} (not reflected in simulated prices)`}
      aria-label={`${symbol} has real-world signals`}
      className={`inline-block w-1.5 h-1.5 rounded-full bg-amber-400 ring-1 ring-amber-600/40 ${className}`}
    />
  );
}
