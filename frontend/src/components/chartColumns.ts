import type { ChartColumn } from "@veta/frontend/components/ChartFigure.tsx";

type FillPoint = { time: string; pct: number; fillPx: number | null | undefined };

/** Table columns for the cumulative fill charts in Executions and Observability. */
export const FILL_TIMELINE_COLUMNS: ChartColumn<FillPoint>[] = [
  { label: "Time", value: (r) => r.time },
  { label: "Filled %", value: (r) => r.pct.toFixed(1) },
  { label: "Fill price", value: (r) => r.fillPx?.toFixed(2) },
];

type RatePoint = { t: number; count: number };

/** Table columns for the orders-per-second sparklines (last 60 s). */
export const ORDER_RATE_COLUMNS: ChartColumn<RatePoint>[] = [
  { label: "Seconds ago", value: (r) => r.t },
  { label: "Orders", value: (r) => r.count },
];
