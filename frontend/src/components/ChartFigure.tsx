import { useSignal } from "@preact/signals-react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";

export type ChartColumn<Row> = {
  label: string;
  value: (row: Row) => string | number | null | undefined;
};

type ChartFigureProps<Row> = {
  /** Accessible name, such as "Yield curve". */
  title: string;
  columns: readonly ChartColumn<Row>[];
  /** Undefined while loading: the table then says there is no data. */
  rows?: readonly Row[];
  children: ReactNode;
  className?: string;
  testId?: string;
};

const MAX_ROWS = 500;

/** Recharts drawing and legend: unnamed graphics a screen reader would read as clutter. */
const CHART_DRAWING = "svg.recharts-surface, .recharts-legend-wrapper";

/**
 * Escape hides the chart's hover tooltip until the pointer leaves the chart
 * (WCAG 1.4.13). Returns whether tooltips are hidden and the figure's handlers.
 */
function useDismissableTooltip() {
  const hovering = useSignal(false);
  const dismissed = useSignal(false);
  useEffect(() => {
    if (!hovering.value) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissed.value = true;
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hovering.value, dismissed]);
  const handlers = {
    onPointerEnter: () => {
      hovering.value = true;
    },
    onPointerLeave: () => {
      hovering.value = false;
      dismissed.value = false;
    },
  };
  return { dismissed: dismissed.value, handlers };
}

/** The figure's name and table carry the chart's meaning, so its drawing is hidden. */
function useHiddenChartDrawing(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const hide = () => {
      for (const el of root.querySelectorAll(CHART_DRAWING)) el.setAttribute("aria-hidden", "true");
    };
    hide();
    const observer = new MutationObserver(hide);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ref]);
}

const cellText = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === "" ? "n/a" : String(v);

function ChartTable<Row>({
  title,
  columns,
  rows,
}: Pick<ChartFigureProps<Row>, "title" | "columns"> & { rows: readonly Row[] }) {
  // Cell text per row, worked out once; a row's text doubles as its key.
  const shown = rows.slice(-MAX_ROWS).map((row) => columns.map((c) => cellText(c.value(row))));
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-[10px] font-mono tabular-nums">
        <caption className="sr-only">{title}, data table</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {columns.map((c) => (
              <th key={c.label} scope="col" className="px-2 py-1 text-left text-label font-medium">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-2 py-2 text-muted">
                No data
              </td>
            </tr>
          )}
          {shown.map((cells) => (
            <tr key={cells.join("\u241f")} className="border-t border-panel">
              {cells.map((text, col) => (
                <td key={columns[col].label} className="px-2 py-0.5 text-default">
                  {text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Wraps a chart with an accessible name and a "Table" toggle that shows the
 * chart's data as a table in its place (WCAG 1.1.1, 1.4.1, 2.1.1): the values a
 * chart shows by position and colour are then readable by screen readers,
 * reachable by keyboard and legible at any zoom.
 */
export function ChartFigure<Row>({
  title,
  columns,
  rows = [],
  children,
  className = "",
  testId,
}: ChartFigureProps<Row>) {
  const asTable = useSignal(false);
  const chartRef = useRef<HTMLDivElement>(null);
  useHiddenChartDrawing(chartRef);
  const tooltip = useDismissableTooltip();
  return (
    <figure
      aria-label={title}
      data-testid={testId}
      data-tooltips={tooltip.dismissed ? "hidden" : undefined}
      {...tooltip.handlers}
      className={`relative m-0 flex h-full w-full flex-col ${className}`}
    >
      <button
        type="button"
        aria-pressed={asTable.value}
        aria-label={`Show ${title} as a table`}
        title={asTable.value ? "Show chart" : "Show data as a table"}
        data-testid="chart-table-toggle"
        onClick={() => {
          asTable.value = !asTable.value;
        }}
        className="absolute right-0 top-0 z-20 min-w-6 min-h-6 px-1.5 rounded border border-divider bg-panel text-[10px] text-label hover:bg-divider"
      >
        {asTable.value ? "Chart" : "Table"}
      </button>
      <div className="relative min-h-0 flex-1">
        {/* The chart stays mounted under the table: canvas charts keep their state. */}
        <div ref={chartRef} aria-hidden={asTable.value} className="h-full w-full">
          {children}
        </div>
        {asTable.value && (
          <div className="absolute inset-0 z-10 bg-page pt-7">
            <ChartTable title={title} columns={columns} rows={rows} />
          </div>
        )}
      </div>
    </figure>
  );
}
