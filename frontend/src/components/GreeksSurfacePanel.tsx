import { useSignal } from "@preact/signals-react";
import { type ChartColumn, ChartFigure } from "@veta/frontend/components/ChartFigure.tsx";
/**
 * Greeks Surface Panel
 *
 * Visualises delta, gamma, theta, and vega across the strike surface for a
 * given symbol and expiry.  Data from GET /analytics/greeks-surface/:symbol.
 */
import { useLinkedEquity } from "@veta/frontend/hooks/useLinkedSymbol.ts";
import { useGetGreeksSurfaceQuery } from "@veta/frontend/store/analyticsApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { selectSymbols } from "@veta/frontend/store/selectors.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type GreekRow = {
  moneyness: number;
  delta: number;
  "gamma×100": number;
  theta: number;
  vega: number;
};

const GREEK_COLUMNS: ChartColumn<GreekRow>[] = [
  { label: "Moneyness", value: (r) => r.moneyness.toFixed(2) },
  { label: "Delta", value: (r) => r.delta.toFixed(4) },
  { label: "Gamma ×100", value: (r) => r["gamma×100"].toFixed(4) },
  { label: "Theta", value: (r) => r.theta.toFixed(4) },
  { label: "Vega", value: (r) => r.vega.toFixed(4) },
];

const EXPIRY_PRESETS = [
  { label: "7d", secs: 7 * 86_400 },
  { label: "14d", secs: 14 * 86_400 },
  { label: "30d", secs: 30 * 86_400 },
  { label: "60d", secs: 60 * 86_400 },
  { label: "90d", secs: 90 * 86_400 },
];

interface TooltipPayloadItem {
  name: string;
  value: number;
  dataKey: string;
  color?: string;
}
function SurfaceTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface border border-divider rounded px-2 py-1.5 text-[10px]">
      <div className="text-label mb-1">
        K/S = <span className="tabular-nums text-secondary">{(label as number).toFixed(3)}</span>
      </div>
      {(payload as { name: string; value: number; color: string }[]).map((p) => (
        <div key={p.name} style={{ color: p.color }} className="tabular-nums">
          {p.name}: {p.value >= 0 ? "" : ""}
          {p.value.toFixed(4)}
        </div>
      ))}
    </div>
  );
}

export function GreeksSurfacePanel() {
  const symbols = useAppSelector(selectSymbols);
  const symbol = useLinkedEquity(symbols[0] ?? "AAPL");
  const expirySecs = useSignal(30 * 86_400);

  const { data, isFetching, error } = useGetGreeksSurfaceQuery(
    { symbol: symbol.value, expirySecs: expirySecs.value },
    { skip: !symbol.value }
  );

  const chartData = data?.strikes.map((pt) => ({
    moneyness: pt.moneyness,
    delta: pt.callDelta,
    "gamma×100": pt.gamma * 100,
    theta: pt.theta,
    vega: pt.vega,
  }));

  return (
    <div className="flex flex-col h-full bg-page text-default text-xs">
      {/* Panel header */}
      <div className="px-4 py-2.5 border-b border-panel shrink-0">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide">
          Greeks Surface
        </span>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-panel shrink-0 flex-wrap">
        <select
          aria-label="Symbol"
          value={symbol.value}
          onChange={(e) => {
            symbol.value = e.target.value;
          }}
          className="bg-panel border border-divider rounded px-2 py-1 text-[11px] text-secondary"
        >
          {symbols.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <div className="flex gap-1">
          {EXPIRY_PRESETS.map(({ label, secs }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                expirySecs.value = secs;
              }}
              className={`text-[10px] px-2 py-0.5 rounded transition-colors ${
                expirySecs.value === secs
                  ? "bg-blue-700 text-white"
                  : "bg-panel text-label hover:bg-divider"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {isFetching && <span className="text-[10px] text-subtle ml-auto">Loading…</span>}
      </div>

      {/* Summary bar */}
      {data && (
        <div className="flex items-center gap-3 px-4 py-1.5 border-b border-panel shrink-0">
          <span className="text-[10px] text-muted">Spot ${data.spotPrice.toFixed(2)}</span>
          <span className="text-[10px] text-muted">IV {(data.impliedVol * 100).toFixed(1)}%</span>
          <span className="text-[10px] text-subtle">{data.strikes.length} strikes</span>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="px-4 py-2 text-red-400 text-[10px] border-b border-panel">
          {("data" in error ? (error.data as { error?: string })?.error : null) ?? "Failed to load"}
        </div>
      )}

      {/* Chart */}
      {chartData && chartData.length > 0 ? (
        <div className="flex-1 min-h-0 px-2 py-2">
          <ChartFigure title="Greeks by moneyness" columns={GREEK_COLUMNS} rows={chartData}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 4, right: 16, bottom: 16, left: -8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLOR.CHART_GRID} />
                <XAxis
                  dataKey="moneyness"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tick={{ fill: COLOR.CHART_AXIS, fontSize: 9 }}
                  tickFormatter={(v: number) => v.toFixed(2)}
                  label={{
                    value: "Moneyness (K/S)",
                    position: "insideBottom",
                    fill: "#4b5563",
                    fontSize: 9,
                    dy: 12,
                  }}
                />
                <YAxis
                  tick={{ fill: COLOR.CHART_AXIS, fontSize: 9 }}
                  tickFormatter={(v: number) => v.toFixed(2)}
                  width={36}
                />
                <Tooltip content={<SurfaceTooltip />} />
                <Legend iconSize={8} wrapperStyle={{ fontSize: "9px", paddingTop: "4px" }} />
                <ReferenceLine
                  x={1.0}
                  stroke={COLOR.CHART_TOOLTIP_BORDER}
                  strokeDasharray="4 2"
                  label={{ value: "ATM", fill: COLOR.CHART_AXIS, fontSize: 8 }}
                />
                <Line
                  dataKey="delta"
                  stroke={COLOR.UP}
                  dot={false}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="gamma×100"
                  stroke="#60a5fa"
                  dot={false}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="theta"
                  stroke={COLOR.DOWN}
                  dot={false}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="vega"
                  stroke="#a78bfa"
                  dot={false}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartFigure>
        </div>
      ) : (
        !isFetching && (
          <div className="flex-1 flex items-center justify-center text-muted text-[11px]">
            {error ? "Could not load surface data" : "Select a symbol to view Greeks surface"}
          </div>
        )
      )}

      {data && (
        <div className="px-4 py-1.5 border-t border-panel shrink-0 text-[9px] text-muted">
          {formatUtcTime(data.computedAt)} · For educational use only
        </div>
      )}
    </div>
  );
}
