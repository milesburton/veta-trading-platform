/**
 * Price Fan Panel, GBM forward price projection
 *
 * Shows Monte Carlo confidence bands (p5/p25/p50/p75/p95) for a selected
 * equity symbol over a chosen horizon.  Auto-refreshes every 60 seconds.
 */

import { useSignal } from "@preact/signals-react";
import { type ChartColumn, ChartFigure } from "@veta/frontend/components/ChartFigure.tsx";
import { useLinkedSymbol } from "@veta/frontend/hooks/useLinkedSymbol.ts";
import { useGetPriceFanQuery } from "@veta/frontend/store/analyticsApi.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import { useEffect } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type FanRow = { label: string; p5: number; p25: number; p50: number; p75: number; p95: number };

const FAN_COLUMNS: ChartColumn<FanRow>[] = [
  { label: "Horizon", value: (r) => r.label },
  { label: "P5", value: (r) => r.p5.toFixed(2) },
  { label: "P25", value: (r) => r.p25.toFixed(2) },
  { label: "Median", value: (r) => r.p50.toFixed(2) },
  { label: "P75", value: (r) => r.p75.toFixed(2) },
  { label: "P95", value: (r) => r.p95.toFixed(2) },
];

interface HorizonPreset {
  label: string;
  steps: number;
  stepSecs: number;
}

const HORIZONS: HorizonPreset[] = [
  { label: "1h", steps: 6, stepSecs: 600 },
  { label: "4h", steps: 8, stepSecs: 1800 },
  { label: "1d", steps: 24, stepSecs: 3600 },
  { label: "1w", steps: 7, stepSecs: 86_400 },
];

function formatStepLabel(tSecs: number, stepSecs: number): string {
  const total = tSecs;
  if (stepSecs >= 86_400) return `+${Math.round(total / 86_400)}d`;
  if (stepSecs >= 3600) return `+${Math.round(total / 3600)}h`;
  return `+${Math.round(total / 60)}m`;
}

// The symbol text box shows the linked instrument whenever the link changes.
function useInputFollowing(value: string) {
  const input = useSignal(value);
  useEffect(() => {
    input.value = value;
  }, [value, input]);
  return input;
}

export function PriceFanPanel() {
  const symbol = useLinkedSymbol("AAPL");
  const inputValue = useInputFollowing(symbol.value);
  const horizonIdx = useSignal(2);

  const horizon = HORIZONS[horizonIdx.value];

  const { data, isFetching, isError } = useGetPriceFanQuery(
    { symbol: symbol.value, steps: horizon.steps, stepSecs: horizon.stepSecs },
    { pollingInterval: 60_000, skip: !symbol.value }
  );

  function handleSymbolSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = inputValue.value.trim().toUpperCase();
    if (trimmed) symbol.value = trimmed;
  }

  const steps = data?.steps ?? [];
  const spotPrice = data?.spotPrice ?? 0;
  const impliedVol = data?.impliedVol ?? 0;

  // Build chart data: prepend step 0 (spot) so the fan starts at current price
  const chartData = [
    {
      label: "now",
      tSecs: 0,
      p5: spotPrice,
      p25: spotPrice,
      p50: spotPrice,
      p75: spotPrice,
      p95: spotPrice,
    },
    ...steps.map((s) => ({
      label: formatStepLabel(s.tSecs, horizon.stepSecs),
      tSecs: s.tSecs,
      p5: +s.p5.toFixed(2),
      p25: +s.p25.toFixed(2),
      p50: +s.p50.toFixed(2),
      p75: +s.p75.toFixed(2),
      p95: +s.p95.toFixed(2),
    })),
  ];

  // Recharts Area requires [lo, hi] pairs via dataKey for stacked areas.
  // We use a derived dataset with p5, band1 (p25-p5), band2 (p75-p25), band3 (p95-p75).
  const areaData = chartData.map((d) => ({
    label: d.label,
    p5: +d.p5.toFixed(2),
    band1: +(d.p25 - d.p5).toFixed(2), // p5 → p25
    band2: +(d.p75 - d.p25).toFixed(2), // p25 → p75
    band3: +(d.p95 - d.p75).toFixed(2), // p75 → p95
    p50: +d.p50.toFixed(2),
  }));

  const yMin = steps.length > 0 ? Math.min(...steps.map((s) => s.p5)) * 0.995 : undefined;
  const yMax = steps.length > 0 ? Math.max(...steps.map((s) => s.p95)) * 1.005 : undefined;

  return (
    <div className="h-full flex flex-col bg-page text-secondary overflow-hidden text-xs">
      <div className="px-3 py-2 border-b border-panel shrink-0 flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide shrink-0">
          Price Fan · GBM Projection
        </span>
        <form onSubmit={handleSymbolSubmit} className="flex gap-1 items-center">
          <input
            type="text"
            value={inputValue.value}
            onChange={(e) => {
              inputValue.value = e.target.value.toUpperCase();
            }}
            placeholder="AAPL"
            className="w-20 bg-surface border border-divider rounded px-1.5 py-0.5 text-[10px] text-secondary font-mono focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            className="text-[10px] px-2 py-0.5 rounded bg-blue-900/40 border border-blue-700/50 text-blue-300 hover:bg-blue-800/50"
          >
            Go
          </button>
        </form>
        <div className="flex gap-1 ml-auto">
          {HORIZONS.map((h, i) => (
            <button
              key={h.label}
              type="button"
              onClick={() => {
                horizonIdx.value = i;
              }}
              className={`text-[10px] px-2 py-0.5 rounded border ${
                i === horizonIdx.value
                  ? "bg-blue-800/60 border-blue-600 text-blue-200"
                  : "bg-surface border-divider text-label hover:text-secondary"
              }`}
            >
              {h.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 px-2 py-2">
        {isError ? (
          <div className="flex items-center justify-center h-full text-red-400 text-[10px]">
            Failed to load fan data for {symbol.value}
          </div>
        ) : steps.length === 0 && !isFetching ? (
          <div className="flex items-center justify-center h-full text-muted text-[10px]">
            {symbol.value ? `No data for ${symbol.value}` : "Enter a symbol"}
          </div>
        ) : (
          <ChartFigure title="Price fan" columns={FAN_COLUMNS} rows={chartData}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={areaData} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLOR.CHART_GRID} />
                <XAxis dataKey="label" tick={{ fontSize: 9, fill: COLOR.CHART_AXIS }} />
                <YAxis
                  domain={[yMin ?? "auto", yMax ?? "auto"]}
                  tickFormatter={(v: number) => `$${v.toFixed(0)}`}
                  tick={{ fontSize: 9, fill: COLOR.CHART_AXIS }}
                />
                <Tooltip
                  contentStyle={{
                    background: COLOR.CHART_TOOLTIP_BG,
                    border: "1px solid #374151",
                    borderRadius: 4,
                    fontSize: 9,
                    color: "rgb(var(--gray-300))",
                  }}
                  formatter={(v: number, name: string) => {
                    if (name === "p50") return [`$${v.toFixed(2)}`, "median"];
                    return [null, null]; // hide band segments from tooltip
                  }}
                />
                {/* Stacked areas: p5 base (transparent), then 3 bands */}
                <Area
                  dataKey="p5"
                  stackId="fan"
                  stroke="none"
                  fill="transparent"
                  isAnimationActive={false}
                  legendType="none"
                />
                <Area
                  dataKey="band1"
                  stackId="fan"
                  stroke="none"
                  fill={COLOR.LIMIT}
                  fillOpacity={0.12}
                  isAnimationActive={false}
                  legendType="none"
                />
                <Area
                  dataKey="band2"
                  stackId="fan"
                  stroke="none"
                  fill={COLOR.LIMIT}
                  fillOpacity={0.22}
                  isAnimationActive={false}
                  legendType="none"
                />
                <Area
                  dataKey="band3"
                  stackId="fan"
                  stroke="none"
                  fill={COLOR.LIMIT}
                  fillOpacity={0.12}
                  isAnimationActive={false}
                  legendType="none"
                />
                <Line
                  type="monotone"
                  dataKey="p50"
                  stroke={COLOR.LIMIT}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                {spotPrice > 0 && (
                  <ReferenceLine
                    y={spotPrice}
                    stroke={COLOR.CHART_AXIS}
                    strokeDasharray="4 3"
                    strokeWidth={1}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </ChartFigure>
        )}
      </div>

      <div className="px-3 py-1 border-t border-panel shrink-0 flex items-center gap-3 text-[9px] text-subtle">
        {data && (
          <>
            <span>Vol: {(impliedVol * 100).toFixed(1)}%</span>
            <span>·</span>
            <span>500 paths</span>
            <span>·</span>
            <span>p5 / p25–p75 / p95 bands</span>
            <span className="ml-auto">{isFetching ? "refreshing…" : "refreshes 60s"}</span>
          </>
        )}
      </div>
    </div>
  );
}
