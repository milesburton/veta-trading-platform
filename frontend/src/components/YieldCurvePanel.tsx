/**
 * Yield Curve Panel
 *
 * Three zones:
 *  1. Nelson-Siegel spot yield curve (line chart)
 *  2. Implied forward rate chips
 *  3. Collapsible bond pricing form
 */

import { useSignal } from "@preact/signals-react";
import { type ChartColumn, ChartFigure } from "@veta/frontend/components/ChartFigure.tsx";
import {
  useGetBondPriceMutation,
  useGetYieldCurveMutation,
} from "@veta/frontend/store/analyticsApi.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import type {
  BondPriceResponse,
  ForwardRate,
  YieldCurvePoint,
} from "@veta/frontend/types/analytics.ts";
import { useEffect } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const YIELD_COLUMNS: ChartColumn<{ label: string; rate: number }>[] = [
  { label: "Tenor", value: (r) => r.label },
  { label: "Spot yield %", value: (r) => r.rate.toFixed(3) },
];

function ForwardChip({ fwd, prevRate }: { fwd: ForwardRate; prevRate?: number }) {
  const isInverted = prevRate !== undefined && fwd.rate < prevRate;
  const textClass = isInverted ? "text-red-400" : "text-green-400";
  const borderClass = isInverted ? "border-red-700/60" : "border-green-700/60";
  return (
    <div
      className={`flex flex-col items-center justify-center rounded bg-surface border ${borderClass} px-2 py-1.5 min-w-0`}
    >
      <span className={`text-sm font-bold font-mono tabular-nums leading-none ${textClass}`}>
        {(fwd.rate * 100).toFixed(2)}%
      </span>
      <span className="mt-0.5 text-[9px] text-muted text-center leading-tight">
        {fwd.label} fwd
      </span>
    </div>
  );
}

function BondMetric({
  label,
  value,
  textClass = "text-secondary",
}: {
  label: string;
  value: string;
  textClass?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded bg-surface border border-divider/60 px-2 py-1.5 min-w-0">
      <span className={`text-sm font-bold font-mono tabular-nums leading-none ${textClass}`}>
        {value}
      </span>
      <span className="mt-0.5 text-[9px] text-muted text-center leading-tight">{label}</span>
    </div>
  );
}

export function YieldCurvePanel() {
  const [fetchCurve, { data: curveData, isLoading: curveLoading }] = useGetYieldCurveMutation();
  const [priceBond, { data: bondData, isLoading: bondLoading }] = useGetBondPriceMutation();

  const showBond = useSignal(false);
  const face = useSignal("1000");
  const couponRate = useSignal("5");
  const periodsPerYear = useSignal("2");
  const totalPeriods = useSignal("20");
  const yieldAnnual = useSignal("4.5");

  useEffect(() => {
    fetchCurve({});
  }, [fetchCurve]);

  function handlePriceBond() {
    priceBond({
      face: Number(face.value),
      couponRate: Number(couponRate.value) / 100,
      periodsPerYear: Number(periodsPerYear.value),
      totalPeriods: Number(totalPeriods.value),
      yieldAnnual: Number(yieldAnnual.value) / 100,
    });
  }

  const curve: YieldCurvePoint[] = curveData?.curve ?? [];
  const fwds: ForwardRate[] = curveData?.forwardRates ?? [];
  const bond: BondPriceResponse | undefined = bondData;

  const chartData = curve.map((p) => ({
    label: p.tenorLabel,
    rate: +(p.spotRate * 100).toFixed(3),
  }));

  return (
    <div className="h-full flex flex-col bg-page text-secondary overflow-hidden text-xs">
      {/* Header */}
      <div className="px-3 py-2 border-b border-panel shrink-0 flex items-center justify-between">
        <span className="text-[11px] font-semibold text-label uppercase tracking-wide">
          Yield Curve · Nelson-Siegel
        </span>
        <button
          type="button"
          onClick={() => fetchCurve({})}
          disabled={curveLoading}
          className="text-[10px] px-2 py-0.5 rounded bg-blue-900/40 border border-blue-700/50 text-blue-300 hover:bg-blue-800/50 disabled:opacity-40"
        >
          {curveLoading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {/* Zone 1: spot yield curve chart */}
      <div className="px-2 pt-2 shrink-0" style={{ height: 180 }}>
        {curve.length === 0 ? (
          <div className="flex items-center justify-center h-full text-muted text-[10px]">
            {curveLoading ? "Computing curve…" : "No data"}
          </div>
        ) : (
          <ChartFigure title="Spot yield curve" columns={YIELD_COLUMNS} rows={chartData}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={COLOR.CHART_GRID} />
                <XAxis dataKey="label" tick={{ fontSize: 9, fill: COLOR.CHART_AXIS }} />
                <YAxis
                  tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                  tick={{ fontSize: 9, fill: COLOR.CHART_AXIS }}
                  domain={["auto", "auto"]}
                />
                <Tooltip
                  contentStyle={{
                    background: COLOR.CHART_TOOLTIP_BG,
                    border: "1px solid #374151",
                    borderRadius: 4,
                    fontSize: 9,
                    color: "rgb(var(--gray-300))",
                  }}
                  formatter={(v: number) => [`${v.toFixed(3)}%`, "Yield"]}
                />
                <Line
                  type="monotone"
                  dataKey="rate"
                  stroke={COLOR.LIMIT}
                  strokeWidth={2}
                  dot={{ r: 3, fill: COLOR.LIMIT }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </ChartFigure>
        )}
      </div>

      {/* Zone 2: forward rate chips */}
      {fwds.length > 0 && (
        <div className="px-3 py-2 shrink-0">
          <div className="text-[9px] text-subtle uppercase tracking-wider mb-1.5">
            Implied Forward Rates
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {fwds.map((fwd, i) => (
              <ForwardChip
                key={fwd.label}
                fwd={fwd}
                prevRate={i > 0 ? fwds[i - 1].rate : undefined}
              />
            ))}
          </div>
        </div>
      )}

      {/* Zone 3: bond pricing (collapsible) */}
      <div className="border-t border-panel shrink-0">
        <button
          type="button"
          onClick={() => {
            showBond.value = !showBond.value;
          }}
          aria-expanded={showBond.value}
          className="w-full text-left px-3 py-1.5 text-[10px] text-muted hover:text-default flex items-center gap-1"
        >
          <span aria-hidden="true">{showBond.value ? "▾" : "▸"}</span>
          Bond Pricing (price / duration / convexity / DV01)
        </button>

        {showBond.value && (
          <div className="px-3 pb-3">
            {/* Form inputs */}
            <div className="grid grid-cols-5 gap-1.5 mb-2">
              {[
                { label: "Face", signal: face },
                { label: "Coupon %", signal: couponRate },
                { label: "Freq/yr", signal: periodsPerYear },
                { label: "Periods", signal: totalPeriods },
                { label: "Yield %", signal: yieldAnnual },
              ].map(({ label, signal }) => {
                const id = `bond-${label.toLowerCase().replace(/[^a-z]/g, "-")}`;
                return (
                  <div key={label} className="flex flex-col gap-0.5">
                    <label htmlFor={id} className="text-[9px] text-subtle">
                      {label}
                    </label>
                    <input
                      id={id}
                      type="number"
                      value={signal.value}
                      onChange={(e) => {
                        signal.value = e.target.value;
                      }}
                      className="w-full bg-surface border border-divider rounded px-1.5 py-1 text-[10px] text-secondary font-mono focus:outline-none focus:border-blue-600"
                    />
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handlePriceBond}
              disabled={bondLoading}
              className="mb-2 px-3 py-1 rounded bg-blue-900/40 border border-blue-700/50 text-blue-300 text-[10px] hover:bg-blue-800/50 disabled:opacity-40"
            >
              {bondLoading ? "Pricing…" : "Price Bond"}
            </button>

            {bond && (
              <div className="grid grid-cols-4 gap-1.5">
                <BondMetric
                  label="Price"
                  value={`$${bond.price.toFixed(2)}`}
                  textClass="text-blue-400"
                />
                <BondMetric
                  label="Mod Duration"
                  value={bond.modifiedDuration.toFixed(3)}
                  textClass="text-yellow-400"
                />
                <BondMetric
                  label="Convexity"
                  value={bond.convexity.toFixed(3)}
                  textClass="text-purple-400"
                />
                <BondMetric
                  label="DV01"
                  value={`$${bond.dv01.toFixed(4)}`}
                  textClass="text-green-400"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
