import { useSignal } from "@preact/signals-react";
import { type ChartColumn, ChartFigure } from "@veta/frontend/components/ChartFigure.tsx";
import { useGetDurationLadderMutation } from "@veta/frontend/store/analyticsApi.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import type { BondPosition } from "@veta/frontend/types/analytics.ts";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type LadderRow = Record<string, number | string>;

const ladderColumns = (bonds: number): ChartColumn<LadderRow>[] => [
  { label: "Tenor", value: (r) => r.tenor },
  ...Array.from({ length: bonds }, (_, i) => ({
    label: `Bond ${i + 1} DV01`,
    value: (r: LadderRow) => r[`bond${i}`],
  })),
  { label: "Net DV01", value: (r) => r._netDv01 },
];

interface PositionRow {
  faceValue: string;
  couponRate: string;
  totalPeriods: string;
  yieldAnnual: string;
  quantity: string;
}

const DEFAULT_POSITIONS: PositionRow[] = [
  {
    faceValue: "1000",
    couponRate: "4.75",
    totalPeriods: "4",
    yieldAnnual: "4.88",
    quantity: "10",
  },
  {
    faceValue: "1000",
    couponRate: "4.25",
    totalPeriods: "10",
    yieldAnnual: "4.35",
    quantity: "5",
  },
  {
    faceValue: "1000",
    couponRate: "4.38",
    totalPeriods: "20",
    yieldAnnual: "4.45",
    quantity: "8",
  },
  {
    faceValue: "1000",
    couponRate: "5.40",
    totalPeriods: "20",
    yieldAnnual: "5.55",
    quantity: "-3",
  },
  {
    faceValue: "1000",
    couponRate: "4.63",
    totalPeriods: "60",
    yieldAnnual: "4.68",
    quantity: "2",
  },
];

const BAR_COLORS = [COLOR.LIMIT, "#22c55e", COLOR.VWAP, "#ef4444", COLOR.TWAP];
const TENOR_LABELS = ["3m", "1y", "2y", "5y", "10y", "30y"];

export function DurationLadderPanel() {
  const positions = useSignal<PositionRow[]>(DEFAULT_POSITIONS);
  const [compute, { data, isLoading, isError }] = useGetDurationLadderMutation();

  function updatePosition(idx: number, field: keyof PositionRow, value: string) {
    positions.value = positions.value.map((p, i) => (i === idx ? { ...p, [field]: value } : p));
  }

  function handleCompute() {
    const bondPositions: BondPosition[] = positions.value.map((p) => ({
      faceValue: Number(p.faceValue),
      couponRate: Number(p.couponRate) / 100,
      totalPeriods: Number(p.totalPeriods),
      periodsPerYear: 2,
      yieldAnnual: Number(p.yieldAnnual) / 100,
      quantity: Number(p.quantity),
    }));
    compute({ positions: bondPositions });
  }

  const chartData = data
    ? TENOR_LABELS.map((tenorLabel) => {
        const bucket = data.buckets.find((b) => b.tenorLabel === tenorLabel);
        const entry: Record<string, number | string> = { tenor: tenorLabel };
        data.positions.forEach((pos, i) => {
          const contrib = pos.contributions.find((c) => c.tenorLabel === tenorLabel);
          entry[`bond${i}`] = contrib ? Number(contrib.dv01Contribution.toFixed(4)) : 0;
        });
        entry._netDv01 = bucket ? bucket.netDv01 : 0;
        return entry;
      })
    : [];

  const totalDv01 = data?.totalPortfolioDv01 ?? 0;
  const dv01Color = totalDv01 >= 0 ? "text-emerald-400" : "text-red-400";

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Duration Ladder · DV01 by Tenor</span>
        <span className="rounded bg-purple-900/40 px-2 py-0.5 text-[10px] text-purple-300">
          Key-Rate Buckets
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[10px]">
          <thead>
            <tr className="border-b border-divider text-label">
              <th className="py-1 pr-2 text-left">#</th>
              <th className="py-1 pr-2 text-right">Face $</th>
              <th className="py-1 pr-2 text-right">Cpn %</th>
              <th className="py-1 pr-2 text-right">Periods</th>
              <th className="py-1 pr-2 text-right">Yld %</th>
              <th className="py-1 text-right">Qty (±)</th>
            </tr>
          </thead>
          <tbody>
            {positions.value.map((pos, idx) => (
              // oxlint-disable-next-line react/no-array-index-key -- positions are identified by index
              <tr key={idx} className="border-b border-panel">
                <td className="py-0.5 pr-2 text-muted">{idx + 1}</td>
                {(
                  [
                    ["faceValue", "Face value"],
                    ["couponRate", "Coupon rate"],
                    ["totalPeriods", "Total periods"],
                    ["yieldAnnual", "Annual yield"],
                    ["quantity", "Quantity"],
                  ] as const
                ).map(([field, label]) => (
                  <td key={field} className="pr-1">
                    <input
                      type="number"
                      aria-label={`Row ${idx + 1} ${label}`}
                      className="w-16 rounded border border-divider bg-panel px-1 py-0.5 text-right text-[10px] focus:border-blue-500 focus:outline-none"
                      value={pos[field]}
                      step={field === "quantity" ? "1" : "0.01"}
                      onChange={(e) => updatePosition(idx, field, e.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        onClick={handleCompute}
        disabled={isLoading}
        className="w-full rounded bg-purple-700 py-1.5 text-xs font-semibold text-white hover:bg-purple-600 disabled:opacity-50"
      >
        {isLoading ? "Computing…" : "Compute Ladder"}
      </button>

      {isError && (
        <p className="text-center text-red-400">Failed to compute, check analytics service.</p>
      )}

      {data && (
        <>
          <div className="flex items-center justify-between rounded bg-panel p-2">
            <span className="text-label">Portfolio DV01</span>
            <span className={`text-lg font-bold ${dv01Color}`}>
              ${Math.abs(totalDv01).toFixed(2)}
              <span className="ml-1 text-xs text-label">{totalDv01 >= 0 ? "long" : "short"}</span>
            </span>
          </div>

          <div className="h-48 w-full">
            <ChartFigure
              title="DV01 by tenor"
              columns={ladderColumns(positions.value.length)}
              rows={chartData}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 4 }}>
                  <CartesianGrid
                    strokeDasharray="2 4"
                    stroke={COLOR.CHART_TOOLTIP_BORDER}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="tenor"
                    tick={{ fill: "#9ca3af", fontSize: 9 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "#9ca3af", fontSize: 9 }}
                    tickFormatter={(v: number) => `$${Math.abs(v).toFixed(2)}`}
                    axisLine={false}
                    tickLine={false}
                    width={44}
                  />
                  <Tooltip
                    contentStyle={{
                      background: COLOR.CHART_TOOLTIP_BG,
                      border: "1px solid #374151",
                      fontSize: 10,
                    }}
                    labelStyle={{ color: "rgb(var(--gray-200))" }}
                    formatter={(value: number, name: string) => [
                      `$${value.toFixed(4)}`,
                      `Bond ${Number(name.replace("bond", "")) + 1}`,
                    ]}
                  />
                  <ReferenceLine y={0} stroke={COLOR.CHART_AXIS} strokeDasharray="3 3" />
                  {positions.value.map((_, i) => (
                    <Bar
                      // oxlint-disable-next-line react/no-array-index-key -- bond index is the chart series key
                      key={`bond${i}`}
                      dataKey={`bond${i}`}
                      stackId="dv01"
                      fill={BAR_COLORS[i % BAR_COLORS.length]}
                      radius={i === positions.value.length - 1 ? [2, 2, 0, 0] : [0, 0, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </ChartFigure>
          </div>

          <div className="overflow-x-auto rounded bg-panel">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="border-b border-divider text-label">
                  <th className="py-1 pl-2 text-left">Tenor</th>
                  <th className="py-1 pr-2 text-right">Net DV01 ($)</th>
                  <th className="py-1 pr-2 text-right">Direction</th>
                </tr>
              </thead>
              <tbody>
                {data.buckets.map((b) => (
                  <tr key={b.tenorLabel} className="border-b border-divider/50">
                    <td className="py-0.5 pl-2 font-mono text-default">{b.tenorLabel}</td>
                    <td
                      className={`py-0.5 pr-2 text-right font-mono font-semibold ${
                        b.netDv01 >= 0 ? "text-emerald-400" : "text-red-400"
                      }`}
                    >
                      ${Math.abs(b.netDv01).toFixed(4)}
                    </td>
                    <td className="py-0.5 pr-2 text-right text-muted">
                      {b.netDv01 > 0.0001 ? "▲ long" : b.netDv01 < -0.0001 ? "▼ short" : "n/a"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
