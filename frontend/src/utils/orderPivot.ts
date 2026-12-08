import type { GridSummary, PivotField } from "@veta/frontend/types/gridQuery.ts";

export type PivotMeasure = Exclude<keyof GridSummary, "currency">;

export interface PivotPrefs {
  enabled: boolean;
  rowField: PivotField;
  columnField: PivotField | null;
  measure: PivotMeasure;
}

export const DEFAULT_PIVOT: PivotPrefs = {
  enabled: false,
  rowField: "asset",
  columnField: "side",
  measure: "quantity",
};

export const PIVOT_FIELD_LABELS: Record<PivotField, string> = {
  asset: "Asset",
  side: "Side",
  strategy: "Strategy",
  status: "Status",
  desk: "Desk",
  userId: "Booked by",
};

export const MEASURE_LABELS: Record<PivotMeasure, string> = {
  orders: "Number of orders",
  quantity: "Total quantity",
  filled: "Filled quantity",
  fillPct: "Filled %",
  filledValue: "Filled value",
  avgQuantity: "Average order quantity",
  avgFillPrice: "Average fill price",
};

const whole = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });

export function formatMeasure(summary: GridSummary | undefined, measure: PivotMeasure): string {
  if (!summary) return "";
  const value = summary[measure];
  if (value === null) return "n/a";
  if (measure === "fillPct") return `${(value * 100).toFixed(0)}%`;
  if (measure === "avgFillPrice") return value.toFixed(4);
  if (measure === "filledValue") return `${whole(value)} ${summary.currency ?? ""}`.trim();
  return whole(value);
}
