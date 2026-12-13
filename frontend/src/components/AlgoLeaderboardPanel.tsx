import { useSignal } from "@preact/signals-react";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import type { OrderRecord } from "@veta/frontend/types.ts";
import { useEffect, useMemo, useRef } from "react";

interface StrategyMetrics {
  strategy: string;
  orders: number;
  fillRate: number | null;
  avgSlippageBps: number | null;
  totalFilledQty: number;
}

interface StratAcc {
  count: number;
  filled: number;
  expired: number;
  slippageSum: number;
  slippageSamples: number;
  totalFilledQty: number;
}

function computeMetrics(orders: OrderRecord[], windowMs: number): StrategyMetrics[] {
  const cutoff = Date.now() - windowMs;
  const byStrategy = new Map<string, StratAcc>();

  for (const o of orders) {
    if (o.submittedAt <= cutoff) continue;
    let acc = byStrategy.get(o.strategy);
    if (!acc) {
      acc = {
        count: 0,
        filled: 0,
        expired: 0,
        slippageSum: 0,
        slippageSamples: 0,
        totalFilledQty: 0,
      };
      byStrategy.set(o.strategy, acc);
    }
    acc.count++;
    acc.totalFilledQty += o.filled;
    if (o.status === "filled") {
      acc.filled++;
      if (o.avgFillPrice !== undefined && o.limitPrice > 0) {
        acc.slippageSum += Math.abs((o.avgFillPrice - o.limitPrice) / o.limitPrice) * 10_000;
        acc.slippageSamples++;
      }
    } else if (o.status === "expired") {
      acc.expired++;
    }
  }

  const metrics: StrategyMetrics[] = [];
  for (const [strategy, acc] of byStrategy.entries()) {
    const completedCount = acc.filled + acc.expired;
    metrics.push({
      strategy,
      orders: acc.count,
      fillRate: completedCount > 0 ? acc.filled / completedCount : null,
      avgSlippageBps: acc.slippageSamples > 0 ? acc.slippageSum / acc.slippageSamples : null,
      totalFilledQty: acc.totalFilledQty,
    });
  }

  metrics.sort((a, b) => {
    if (a.fillRate === null && b.fillRate === null) return 0;
    if (a.fillRate === null) return 1;
    if (b.fillRate === null) return -1;
    return b.fillRate - a.fillRate;
  });

  return metrics;
}

function FillRateBar({ rate }: { rate: number | null }) {
  if (rate === null) {
    return <span className="text-muted text-[10px]">n/a</span>;
  }

  const pct = Math.round(rate * 100);
  const barColour = pct >= 80 ? "bg-emerald-500" : pct >= 50 ? "bg-amber-500" : "bg-red-500";
  const textColour = pct >= 80 ? "text-emerald-400" : pct >= 50 ? "text-amber-400" : "text-red-400";

  return (
    <div className="flex items-center gap-1.5">
      <div className="w-16 h-1.5 rounded-full bg-panel overflow-hidden shrink-0">
        <div className={`h-full rounded-full ${barColour}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`text-[10px] tabular-nums font-medium ${textColour}`}>{pct}%</span>
    </div>
  );
}

function SlippageCell({ bps }: { bps: number | null }) {
  if (bps === null) {
    return <span className="text-muted text-[10px]">n/a</span>;
  }

  const colourClass =
    bps <= 10 ? "text-emerald-400" : bps <= 50 ? "text-amber-400" : "text-red-400";

  return (
    <span className={`text-[10px] tabular-nums font-medium ${colourClass}`}>
      {bps.toFixed(1)}bp
    </span>
  );
}

export function AlgoLeaderboardPanel() {
  const allOrders = useAppSelector((s) => s.orders.orders);
  const tick = useSignal(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    intervalRef.current = setInterval(() => {
      tick.value = tick.value + 1;
    }, 10_000);
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
    };
  }, [tick]);

  // oxlint-disable react/exhaustive-deps -- tick is intentional for timed refresh
  const metrics = useMemo(() => computeMetrics(allOrders, 300_000), [allOrders, tick.value]);
  // oxlint-enable react/exhaustive-deps

  return (
    <div
      className="flex flex-col h-full bg-page text-default text-xs"
      data-testid="algo-leaderboard-panel"
    >
      <div className="px-4 py-2.5 border-b border-panel shrink-0">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold text-secondary uppercase tracking-wide">
            Algo Leaderboard (last 5 min)
          </span>
          <span className="text-[10px] text-muted">Updates from live order flow</span>
        </div>
      </div>

      <section
        className="flex-1 min-h-0 overflow-y-auto"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region needs keyboard focus (WCAG SC 2.1.1)
        tabIndex={0}
        aria-label="Algo leaderboard"
      >
        {metrics.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-muted text-[11px]">
            No order data in last 5 minutes
          </div>
        ) : (
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-page z-10">
              <tr className="border-b border-panel">
                <th className="text-left px-4 py-1.5 text-[10px] text-muted uppercase tracking-wide font-medium">
                  Strategy
                </th>
                <th className="text-right px-4 py-1.5 text-[10px] text-muted uppercase tracking-wide font-medium">
                  Orders (5m)
                </th>
                <th className="px-4 py-1.5 text-[10px] text-muted uppercase tracking-wide font-medium">
                  Fill Rate
                </th>
                <th className="text-right px-4 py-1.5 text-[10px] text-muted uppercase tracking-wide font-medium">
                  Avg Slippage
                </th>
                <th className="text-right px-4 py-1.5 text-[10px] text-muted uppercase tracking-wide font-medium">
                  Total Filled Qty
                </th>
              </tr>
            </thead>
            <tbody>
              {metrics.map((m, idx) => (
                <tr
                  key={m.strategy}
                  className={`border-b border-surface hover:bg-surface/40 transition-colors ${
                    idx % 2 !== 0 ? "bg-surface/20" : ""
                  }`}
                >
                  <td className="px-4 py-2">
                    <span className="font-mono text-[11px] text-secondary font-medium">
                      {m.strategy}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-[11px] text-default">
                    {m.orders}
                  </td>
                  <td className="px-4 py-2">
                    <FillRateBar rate={m.fillRate} />
                  </td>
                  <td className="px-4 py-2 text-right">
                    <SlippageCell bps={m.avgSlippageBps} />
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-[11px] text-default">
                    {m.totalFilledQty.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
