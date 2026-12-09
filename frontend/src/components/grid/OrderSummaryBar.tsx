import type { GridSummary } from "@veta/frontend/types/gridQuery.ts";
import { formatMeasure } from "@veta/frontend/utils/orderPivot.ts";

const ITEMS = [
  ["orders", "Orders"],
  ["quantity", "Total qty"],
  ["filled", "Filled qty"],
  ["fillPct", "Filled"],
  ["filledValue", "Filled value"],
  ["avgQuantity", "Avg order qty"],
  ["avgFillPrice", "Avg fill price"],
] as const;

export function OrderSummaryBar({ summary }: { summary: GridSummary | undefined }) {
  return (
    <dl
      data-testid="order-summary-bar"
      className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-1.5 border-t border-panel text-[10px] shrink-0"
      title="All orders from the last 24 hours that match the filters, not just the rows shown"
    >
      {ITEMS.map(([measure, label]) => (
        <div key={measure} className="flex gap-1.5">
          <dt className="text-muted">{label}</dt>
          <dd data-testid={`summary-${measure}`} className="tabular-nums text-secondary">
            {summary ? formatMeasure(summary, measure) : "…"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
