/**
 * Instrument Analysis Panel
 *
 * Deep-dive for the symbol received on the incoming channel:
 *  - 7 feature bars (z-score normalised across all tracked symbols)
 *  - Signal direction + score header
 *  - Backtest replay as dual-axis Recharts ComposedChart
 */

import { useSignal } from "@preact/signals-react";
import { type ChartColumn, ChartFigure } from "@veta/frontend/components/ChartFigure.tsx";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import {
  type ReplayFrame,
  useGetIntelligenceReplayMutation,
} from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";
import { useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AdvisoryPanel } from "./AdvisoryPanel.tsx";

const REPLAY_COLUMNS: ChartColumn<{ ts: number; close: number; score: number }>[] = [
  { label: "Time (UTC)", value: (r) => formatUtcTime(r.ts) },
  { label: "Close", value: (r) => r.close.toFixed(2) },
  { label: "Signal score", value: (r) => r.score.toFixed(3) },
];

const FEATURE_LABELS: Record<string, string> = {
  momentum: "Momentum",
  relativeVolume: "Rel. Volume",
  realisedVol: "Realised Vol",
  sectorRelativeStrength: "Sector RS",
  eventScore: "Event Score",
  newsVelocity: "News Vel.",
  sentimentDelta: "Sent. Delta",
};

const FEATURE_KEYS = Object.keys(FEATURE_LABELS);

function FeatureBar({ name, value, zScore }: { name: string; value: number; zScore: number }) {
  const normalised = Math.max(-1, Math.min(1, zScore));
  const isPositive = normalised >= 0;

  return (
    <div className="mb-1">
      <div className="flex justify-between text-[10px] text-label mb-0.5">
        <span>{FEATURE_LABELS[name] ?? name}</span>
        <span className={`tabular-nums ${isPositive ? "text-emerald-400" : "text-red-400"}`}>
          {value.toFixed(4)}
        </span>
      </div>
      <div className="h-1.5 bg-panel rounded overflow-hidden">
        <div
          className="h-full rounded transition-all duration-300"
          style={{
            width: `${Math.abs(normalised) * 50}%`,
            marginLeft: isPositive ? "50%" : `${50 - Math.abs(normalised) * 50}%`,
            backgroundColor: isPositive ? COLOR.UP : COLOR.DOWN,
          }}
        />
      </div>
    </div>
  );
}

interface TooltipPayloadItem {
  name: string;
  value: number;
  dataKey: string;
  color?: string;
}
function ReplayTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  const score = payload.find((p: { dataKey: string }) => p.dataKey === "score");
  const price = payload.find((p: { dataKey: string }) => p.dataKey === "close");
  return (
    <div className="bg-surface border border-divider rounded px-2 py-1 text-[10px]">
      <div className="text-muted mb-0.5">{label != null ? formatUtcTime(label) : ""}</div>
      {price && (
        <div className="text-default">
          Price: <span className="tabular-nums">${(price.value as number).toFixed(2)}</span>
        </div>
      )}
      {score && (
        <div
          style={{
            color: (score.value as number) >= 0 ? COLOR.UP : COLOR.DOWN,
          }}
        >
          Score:{" "}
          <span className="tabular-nums">
            {(score.value as number) >= 0 ? "+" : ""}
            {(score.value as number).toFixed(3)}
          </span>
        </div>
      )}
    </div>
  );
}

export function InstrumentAnalysisPanel() {
  const channelData = useChannelIn();
  const symbol = channelData?.selectedAsset ?? "";
  const signal = useAppSelector((s) => (symbol ? s.intelligence.signals[symbol] : undefined));
  const fv = useAppSelector((s) => (symbol ? s.intelligence.features[symbol] : undefined));

  const allFeatures = useAppSelector((s) => s.intelligence.features);

  const replayFrames = useSignal<ReplayFrame[] | null>(null);
  const replayError = useSignal<string | null>(null);

  const [getIntelligenceReplay, { isLoading: replayLoading }] = useGetIntelligenceReplayMutation();

  const featureStats = useMemo(() => {
    const symbols = Object.keys(allFeatures);
    const stats: Record<string, { mean: number; std: number }> = {};
    for (const key of FEATURE_KEYS) {
      const vals = symbols
        .map((s) => (allFeatures[s] as unknown as Record<string, number>)[key])
        .filter((v) => typeof v === "number" && Number.isFinite(v));
      if (vals.length === 0) {
        stats[key] = { mean: 0, std: 1 };
        continue;
      }
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
      stats[key] = { mean, std: Math.sqrt(variance) || 1 };
    }
    return stats;
  }, [allFeatures]);

  async function runBacktest() {
    if (!symbol) return;
    replayError.value = null;
    replayFrames.value = null;
    try {
      const to = Date.now();
      const from = to - 4 * 60 * 60 * 1000;
      const frames = await getIntelligenceReplay({ symbol, from, to }).unwrap();
      replayFrames.value = frames;
    } catch (err) {
      replayError.value = (err as Error).message;
    }
  }

  if (!symbol) {
    return (
      <div className="h-full flex items-center justify-center text-muted text-xs">
        Link to a channel, waiting for symbol selection
      </div>
    );
  }

  const scoreColor =
    signal?.direction === "long"
      ? "text-emerald-400"
      : signal?.direction === "short"
        ? "text-red-400"
        : "text-label";

  const chartData = replayFrames.value?.map((f) => ({
    ts: f.ts,
    close: f.close,
    score: f.signal.score,
  }));

  return (
    <div className="h-full flex flex-col bg-page text-primary overflow-auto">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-panel shrink-0">
        <span className="text-sm font-mono font-bold text-secondary">{symbol}</span>
        {signal && (
          <>
            <span className={`text-xs font-mono tabular-nums ${scoreColor}`}>
              {signal.score >= 0 ? "+" : ""}
              {signal.score.toFixed(3)}
            </span>
            <span className={`text-xs capitalize px-1.5 py-0.5 rounded ${scoreColor}`}>
              {signal.direction}
            </span>
            <span className="text-xs text-muted ml-auto">
              conf {(signal.confidence * 100).toFixed(0)}%
            </span>
          </>
        )}
      </div>

      <div className="p-3 border-b border-panel shrink-0">
        <div className="text-[10px] text-muted uppercase tracking-wider mb-2">Features</div>
        {fv ? (
          FEATURE_KEYS.map((k) => {
            const raw = (fv as unknown as Record<string, number>)[k] ?? 0;
            const { mean, std } = featureStats[k] ?? { mean: 0, std: 1 };
            return <FeatureBar key={k} name={k} value={raw} zScore={(raw - mean) / std} />;
          })
        ) : (
          <div className="text-xs text-subtle">No feature data yet…</div>
        )}
      </div>

      <div className="p-3 shrink-0">
        <div className="text-[10px] text-muted uppercase tracking-wider mb-2">
          Backtest Replay (last 4h)
        </div>
        <button
          type="button"
          onClick={runBacktest}
          disabled={replayLoading}
          className="px-3 py-1 text-xs bg-panel hover:bg-divider text-default rounded transition-colors disabled:opacity-50"
        >
          {replayLoading ? "Running…" : "Run Backtest"}
        </button>
        {replayError.value && <div className="mt-2 text-xs text-red-400">{replayError.value}</div>}

        {chartData && chartData.length > 0 && (
          <div className="mt-3">
            <div className="text-[10px] text-muted mb-1">{chartData.length} frames</div>
            <ChartFigure
              title={`${symbol} price and signal score`}
              columns={REPLAY_COLUMNS}
              rows={chartData}
            >
              <ResponsiveContainer width="100%" height={160}>
                <ComposedChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={COLOR.CHART_GRID} />
                  <XAxis
                    dataKey="ts"
                    hide
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    scale="time"
                  />
                  {/* Left Y: signal score */}
                  <YAxis
                    yAxisId="score"
                    domain={[-1, 1]}
                    tick={{ fill: "#60a5fa", fontSize: 9 }}
                    width={30}
                    tickFormatter={(v: number) => v.toFixed(1)}
                  />
                  {/* Right Y: price */}
                  <YAxis
                    yAxisId="price"
                    orientation="right"
                    tick={{ fill: "#9ca3af", fontSize: 9 }}
                    width={38}
                    tickFormatter={(v: number) => `$${v.toFixed(0)}`}
                  />
                  <Tooltip content={<ReplayTooltip />} />
                  <ReferenceLine
                    yAxisId="score"
                    y={0}
                    stroke={COLOR.CHART_TOOLTIP_BORDER}
                    strokeDasharray="3 3"
                  />
                  <Line
                    yAxisId="score"
                    dataKey="score"
                    stroke="#60a5fa"
                    dot={false}
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="price"
                    dataKey="close"
                    stroke={COLOR.CHART_AXIS}
                    dot={false}
                    strokeWidth={1}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartFigure>
            <div className="flex gap-4 mt-1 text-[9px] text-subtle">
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-px bg-blue-400" /> Signal score (left)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-px bg-muted" /> Price (right)
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="p-3 shrink-0">
        <AdvisoryPanel symbol={symbol} />
      </div>
    </div>
  );
}
