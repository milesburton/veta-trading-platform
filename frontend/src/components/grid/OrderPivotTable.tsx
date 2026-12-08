import type { GridPivotResult, GridSummary, PivotField } from "@veta/frontend/types/gridQuery.ts";
import {
  formatMeasure,
  MEASURE_LABELS,
  PIVOT_FIELD_LABELS,
  type PivotMeasure,
  type PivotPrefs,
} from "@veta/frontend/utils/orderPivot.ts";

const SELECT_CLASS = "bg-panel text-secondary rounded px-1 py-0.5 text-[10px]";
const FIELDS = Object.entries(PIVOT_FIELD_LABELS) as [PivotField, string][];
const MEASURES = Object.entries(MEASURE_LABELS) as [PivotMeasure, string][];

export function OrderPivotControls({
  prefs,
  onChange,
}: {
  prefs: PivotPrefs;
  onChange: (prefs: PivotPrefs) => void;
}) {
  return (
    <div
      data-testid="pivot-controls"
      className="flex flex-wrap items-center gap-3 px-3 py-1 border-b border-panel text-[10px] text-muted shrink-0"
    >
      <label className="flex items-center gap-1">
        Rows
        <select
          className={SELECT_CLASS}
          value={prefs.rowField}
          onChange={(e) => {
            const rowField = e.target.value as PivotField;
            const columnField = prefs.columnField === rowField ? null : prefs.columnField;
            onChange({ ...prefs, rowField, columnField });
          }}
        >
          {FIELDS.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        Columns
        <select
          className={SELECT_CLASS}
          value={prefs.columnField ?? ""}
          onChange={(e) =>
            onChange({ ...prefs, columnField: (e.target.value || null) as PivotField | null })
          }
        >
          <option value="">None</option>
          {FIELDS.filter(([key]) => key !== prefs.rowField).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        Show
        <select
          className={SELECT_CLASS}
          value={prefs.measure}
          onChange={(e) => onChange({ ...prefs, measure: e.target.value as PivotMeasure })}
        >
          {MEASURES.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const NUM = "px-3 py-1.5 text-right tabular-nums";

export function OrderPivotTable({
  pivot,
  summary,
  prefs,
}: {
  pivot: GridPivotResult;
  summary: GridSummary | undefined;
  prefs: PivotPrefs;
}) {
  const show = (s: GridSummary | undefined) => formatMeasure(s, prefs.measure);
  return (
    <table className="w-full min-w-max text-xs" data-testid="order-pivot-table">
      <thead>
        <tr className="text-muted border-b border-panel sticky top-0 bg-page">
          <th className="px-3 py-2 text-left">{PIVOT_FIELD_LABELS[prefs.rowField]}</th>
          {pivot.columns.map((col) => (
            <th key={col} className="px-3 py-2 text-right">
              {col}
            </th>
          ))}
          <th className="px-3 py-2 text-right">
            {pivot.columns.length > 0 ? "All" : MEASURE_LABELS[prefs.measure]}
          </th>
        </tr>
      </thead>
      <tbody>
        {pivot.rows.map((row) => (
          <tr
            key={row.key}
            data-testid={`pivot-row-${row.key}`}
            className="border-b border-panel/40 hover:bg-panel/20"
          >
            <th scope="row" className="px-3 py-1.5 text-left font-semibold text-secondary">
              {row.key}
            </th>
            {pivot.columns.map((col) => (
              <td key={col} className={`${NUM} text-default`}>
                {show(row.cells[col])}
              </td>
            ))}
            <td className={`${NUM} text-secondary font-semibold`}>{show(row.total)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr
          data-testid="pivot-total"
          className="border-t border-panel sticky bottom-0 bg-page font-semibold text-secondary"
        >
          <th scope="row" className="px-3 py-2 text-left">
            All
          </th>
          {pivot.columns.map((col) => (
            <td key={col} className={NUM}>
              {show(pivot.columnTotals[col])}
            </td>
          ))}
          <td className={NUM}>{show(summary)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
