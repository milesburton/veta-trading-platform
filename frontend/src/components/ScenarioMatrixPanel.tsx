import { useSignal } from "@preact/signals-react";
import { useLinkedSymbol } from "@veta/frontend/hooks/useLinkedSymbol.ts";
import { useGetScenarioMutation } from "@veta/frontend/store/analyticsApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { selectSymbols } from "@veta/frontend/store/selectors.ts";
import type { OptionType, ScenarioCell, ScenarioResponse } from "@veta/frontend/types/analytics.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";
import { useMemo } from "react";

const EXPIRY_OPTIONS = [
  { label: "7d", secs: 7 * 86_400 },
  { label: "14d", secs: 14 * 86_400 },
  { label: "30d", secs: 30 * 86_400 },
  { label: "60d", secs: 60 * 86_400 },
  { label: "90d", secs: 90 * 86_400 },
];

type CellMetric = "pnl" | "pnlPct" | "optionPrice" | "mean" | "p95";

const METRIC_LABELS: Record<CellMetric, string> = {
  pnl: "P&L ($)",
  pnlPct: "P&L (%)",
  optionPrice: "Option Price ($)",
  mean: "MC Mean ($)",
  p95: "MC p95 ($)",
};

function pctLabel(n: number): string {
  return n === 0 ? "ATM" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(0)}%`;
}

function buildShocks(rangePercent: number): number[] {
  const r = rangePercent / 100;
  return [-r, -(r * 0.5), -(r * 0.25), 0, r * 0.25, r * 0.5, r];
}

function buildVolShocks(rangePercent: number): number[] {
  const r = rangePercent / 100;
  return [-r, -(r * 0.5), 0, r * 0.5, r];
}

function divergingColor(val: number, min: number, max: number): string {
  if (max === min) return "#374151";
  const t = Math.max(0, Math.min(1, (val - min) / (max - min)));
  if (t < 0.5) {
    const p = t / 0.5;
    const r = Math.round(239 + (55 - 239) * p);
    const g = Math.round(68 + (65 - 68) * p);
    const b = Math.round(68 + (81 - 68) * p);
    return `rgb(${r},${g},${b})`;
  }
  const p = (t - 0.5) / 0.5;
  const r = Math.round(55 + (34 - 55) * p);
  const g = Math.round(65 + (197 - 65) * p);
  const b = Math.round(81 + (94 - 81) * p);
  return `rgb(${r},${g},${b})`;
}

function priceColor(): string {
  return "#1e3a5f";
}

function cellValue(cell: ScenarioCell, metric: CellMetric): number {
  return cell[metric];
}

function fmtCell(val: number, metric: CellMetric): string {
  if (metric === "pnlPct") {
    return `${val >= 0 ? "+" : ""}${(val * 100).toFixed(1)}%`;
  }
  if (metric === "pnl") return `${val >= 0 ? "+" : ""}${val.toFixed(2)}`;
  return val.toFixed(2);
}

interface CellTooltipProps {
  cell: ScenarioCell | null;
  x: number;
  y: number;
}

function CellTooltip({ cell, x, y }: CellTooltipProps) {
  if (!cell) return null;
  return (
    <div
      className="fixed z-50 pointer-events-none bg-surface border border-divider rounded p-2 text-[10px] shadow-lg"
      style={{ left: x + 12, top: y - 8 }}
    >
      <div className="text-label mb-1">
        Spot {pctLabel(cell.spotPct)} · Vol {pctLabel(cell.volPct)}
      </div>
      <div
        className={`font-mono tabular-nums ${cell.pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}
      >
        P&L: {cell.pnl >= 0 ? "+" : ""}
        {cell.pnl.toFixed(3)}
      </div>
      <div className="text-label">P&L %: {(cell.pnlPct * 100).toFixed(1)}%</div>
      <div className="text-label">Price: ${cell.optionPrice.toFixed(3)}</div>
      <div className="text-label">MC Mean: ${cell.mean.toFixed(3)}</div>
      <div className="text-label">MC p95: ${cell.p95.toFixed(3)}</div>
    </div>
  );
}

export function ScenarioMatrixPanel() {
  const symbols = useAppSelector(selectSymbols);
  const currentPrice = useAppSelector((s) =>
    symbols.length > 0 ? s.market.prices[symbols[0]] : undefined
  );
  const symbol = useLinkedSymbol(symbols[0] ?? "AAPL", (s) => symbols.includes(s));
  const optionType = useSignal<OptionType>("call");
  const strike = useSignal(currentPrice ? currentPrice.toFixed(2) : "");
  const expirySecs = useSignal(30 * 86_400);
  const metric = useSignal<CellMetric>("pnl");
  const result = useSignal<ScenarioResponse | null>(null);
  const spotRange = useSignal(20);
  const volRange = useSignal(20);
  const showRanges = useSignal(false);
  const hovered = useSignal<{ cell: ScenarioCell; x: number; y: number } | null>(null);

  const [getScenario, { isLoading, error }] = useGetScenarioMutation();

  const spotShocks = useMemo(() => buildShocks(spotRange.value), [spotRange.value]);
  const volShocks = useMemo(() => buildVolShocks(volRange.value), [volRange.value]);

  const [minVal, maxVal] = useMemo(() => {
    if (!result.value) return [0, 0];
    const vals = result.value.cells.flatMap((row) => row.map((c) => cellValue(c, metric.value)));
    return [Math.min(...vals), Math.max(...vals)];
  }, [result.value, metric.value]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const k = Number(strike.value);
    if (!k || k <= 0) return;
    try {
      const res = await getScenario({
        symbol: symbol.value,
        optionType: optionType.value,
        strike: k,
        expirySecs: expirySecs.value,
        spotShocks,
        volShocks,
        paths: 1000,
      }).unwrap();
      result.value = res;
    } catch {
      /* error shown below */
    }
  }

  return (
    <div
      className="flex flex-col h-full bg-page text-default text-xs"
      data-testid="scenario-matrix-panel"
    >
      <div className="px-4 py-2.5 border-b border-panel shrink-0">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide">
          Scenario Matrix, Spot / Vol Shocks
        </span>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap gap-2 items-end px-4 py-2 border-b border-panel shrink-0"
      >
        <div className="flex flex-col gap-0.5">
          <label htmlFor="sm-symbol" className="text-[9px] text-subtle uppercase">
            Symbol
          </label>
          <select
            id="sm-symbol"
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
        </div>

        <div className="flex flex-col gap-0.5">
          <span className="text-[9px] text-subtle uppercase">Type</span>
          <div className="flex gap-1">
            {(["call", "put"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  optionType.value = t;
                }}
                className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${
                  optionType.value === t
                    ? t === "call"
                      ? "bg-emerald-800 text-emerald-200"
                      : "bg-red-900 text-red-200"
                    : "bg-panel text-muted hover:text-default"
                }`}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-0.5">
          <label htmlFor="sm-strike" className="text-[9px] text-subtle uppercase">
            Strike ($)
          </label>
          <input
            id="sm-strike"
            type="number"
            min="0.01"
            step="0.01"
            value={strike.value}
            onChange={(e) => {
              strike.value = e.target.value;
            }}
            placeholder="e.g. 150"
            className="bg-panel border border-divider rounded px-2 py-1 text-[11px] text-secondary w-24 placeholder:text-subtle"
          />
        </div>

        <div className="flex flex-col gap-0.5">
          <label htmlFor="sm-expiry" className="text-[9px] text-subtle uppercase">
            Expiry
          </label>
          <select
            id="sm-expiry"
            value={expirySecs.value}
            onChange={(e) => {
              expirySecs.value = Number(e.target.value);
            }}
            className="bg-panel border border-divider rounded px-2 py-1 text-[11px] text-secondary"
          >
            {EXPIRY_OPTIONS.map((o) => (
              <option key={o.secs} value={o.secs}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={isLoading || !strike.value}
          data-testid="run-scenario-btn"
          className="px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-600 disabled:opacity-40 text-[11px] font-semibold text-white transition-colors"
        >
          {isLoading ? "Running…" : "Run Scenario"}
        </button>

        <button
          type="button"
          onClick={() => {
            showRanges.value = !showRanges.value;
          }}
          className="px-2 py-1.5 rounded bg-panel text-muted hover:text-default text-[10px] transition-colors"
        >
          {showRanges.value ? "▲ Ranges" : "▼ Ranges"}
        </button>

        {error && (
          <span className="text-red-400 text-[10px]">
            {("data" in error ? (error.data as { error?: string })?.error : null) ?? "Error"}
          </span>
        )}
      </form>

      {showRanges.value && (
        <div className="flex gap-4 px-4 py-2 border-b border-panel shrink-0">
          <div className="flex flex-col gap-1 flex-1">
            <label htmlFor="spot-range" className="text-[9px] text-subtle uppercase">
              Spot shock ±{spotRange.value}%
            </label>
            <input
              id="spot-range"
              type="range"
              min={5}
              max={50}
              step={5}
              value={spotRange.value}
              onChange={(e) => {
                spotRange.value = Number(e.target.value);
              }}
              className="w-full accent-blue-500 h-1"
            />
          </div>
          <div className="flex flex-col gap-1 flex-1">
            <label htmlFor="vol-range" className="text-[9px] text-subtle uppercase">
              Vol shock ±{volRange.value}%
            </label>
            <input
              id="vol-range"
              type="range"
              min={5}
              max={50}
              step={5}
              value={volRange.value}
              onChange={(e) => {
                volRange.value = Number(e.target.value);
              }}
              className="w-full accent-purple-500 h-1"
            />
          </div>
        </div>
      )}

      {result.value && (
        <>
          {/* Metric picker */}
          <div className="flex gap-1 px-4 py-1.5 border-b border-panel shrink-0">
            {(Object.entries(METRIC_LABELS) as [CellMetric, string][]).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  metric.value = k;
                }}
                className={`text-[9px] px-2 py-0.5 rounded transition-colors ${
                  metric.value === k ? "bg-divider text-primary" : "text-subtle hover:text-label"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Heatmap grid */}
          <div className="flex-1 min-h-0 overflow-auto p-3">
            <div className="text-[9px] text-subtle mb-2">
              Spot ${result.value.spotPrice.toFixed(2)} · Vol{" "}
              {(result.value.impliedVol * 100).toFixed(1)}% · Base $
              {result.value.baselinePrice.toFixed(4)} · Hover for all metrics
            </div>
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- onMouseLeave only clears hover state; no keyboard interaction required */}
            <table
              className="border-collapse text-[10px] w-full"
              data-testid="scenario-table"
              onMouseLeave={() => {
                hovered.value = null;
              }}
            >
              <thead>
                <tr>
                  <th
                    className="text-[9px] text-subtle text-left pr-2 pb-1 font-normal"
                    title="Rows: spot price % shift. Columns: implied vol % shift"
                  >
                    Spot ↓ / Vol →
                  </th>
                  {result.value.volShocks.map((vs) => (
                    <th
                      key={vs}
                      className="text-[9px] text-muted text-center pb-1 px-1 font-semibold min-w-[60px]"
                    >
                      {pctLabel(vs)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.value.cells.map((row, si) => {
                  const r0 = result.value;
                  if (!r0) return null;
                  const spotPct = r0.spotShocks[si];
                  return (
                    <tr key={spotPct}>
                      <td className="text-[9px] text-muted pr-2 font-semibold">
                        {pctLabel(spotPct)}
                      </td>
                      {row.map((cell) => {
                        const val = cellValue(cell, metric.value);
                        const isPnl = metric.value === "pnl" || metric.value === "pnlPct";
                        const bg = isPnl ? divergingColor(val, minVal, maxVal) : priceColor();
                        const textColor = isPnl
                          ? val > (minVal + maxVal) / 2
                            ? "#d1fae5"
                            : "#fee2e2"
                          : "#93c5fd";
                        return (
                          <td
                            key={cell.volPct}
                            className="text-center px-1 py-0.5 rounded-sm text-[10px] tabular-nums font-mono cursor-default"
                            style={{ backgroundColor: bg, color: textColor }}
                            onMouseEnter={(e) => {
                              hovered.value = {
                                cell,
                                x: e.clientX,
                                y: e.clientY,
                              };
                            }}
                            onMouseMove={(e) => {
                              if (hovered.value)
                                hovered.value = { ...hovered.value, x: e.clientX, y: e.clientY };
                            }}
                          >
                            {fmtCell(val, metric.value)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Colour scale legend */}
            {(metric.value === "pnl" || metric.value === "pnlPct") && (
              <div className="flex items-center gap-2 mt-3">
                <span className="text-[9px] text-red-400">Loss</span>
                <div
                  className="flex-1 h-2 rounded"
                  style={{
                    background:
                      "linear-gradient(to right, rgb(239,68,68), rgb(55,65,81), rgb(34,197,94))",
                  }}
                />
                <span className="text-[9px] text-emerald-400">Gain</span>
              </div>
            )}

            <div className="text-[9px] text-divider mt-2 text-right">
              {formatUtcTime(result.value.computedAt)} · 1000 MC paths/cell
            </div>
          </div>
        </>
      )}

      {hovered.value && (
        <CellTooltip cell={hovered.value.cell} x={hovered.value.x} y={hovered.value.y} />
      )}

      {!result.value && (
        <div className="flex-1 flex items-center justify-center text-divider text-[11px]">
          Configure parameters and click Run Scenario
        </div>
      )}
    </div>
  );
}
