import {
  type BarRange,
  PAN_FRACTION,
  panRange,
  ZOOM_FACTOR,
  zoomRange,
} from "@veta/frontend/utils/chartRange.ts";
import type { IChartApi } from "lightweight-charts";
import type { MutableRefObject } from "react";

const navButton =
  "min-w-6 min-h-6 px-1.5 rounded border border-divider bg-panel text-xs text-label hover:bg-divider";

function rangeChanger(chartRef: MutableRefObject<IChartApi | null>) {
  return (change: (range: BarRange) => BarRange) => {
    const timeScale = chartRef.current?.timeScale();
    const range = timeScale?.getVisibleLogicalRange();
    if (timeScale && range) timeScale.setVisibleLogicalRange(change(range));
  };
}

/**
 * Buttons that pan and zoom the chart, so moving through history does not
 * depend on dragging the canvas or a scroll wheel (WCAG 2.5.7, 2.1.1).
 */
export function ChartNavButtons({ chartRef }: { chartRef: MutableRefObject<IChartApi | null> }) {
  const change = rangeChanger(chartRef);
  const buttons = [
    {
      label: "◀",
      name: "Earlier",
      testId: "chart-pan-earlier",
      run: () => change((r) => panRange(r, -PAN_FRACTION)),
    },
    {
      label: "▶",
      name: "Later",
      testId: "chart-pan-later",
      run: () => change((r) => panRange(r, PAN_FRACTION)),
    },
    {
      label: "+",
      name: "Zoom in",
      testId: "chart-zoom-in",
      run: () => change((r) => zoomRange(r, ZOOM_FACTOR)),
    },
    {
      label: "−",
      name: "Zoom out",
      testId: "chart-zoom-out",
      run: () => change((r) => zoomRange(r, 1 / ZOOM_FACTOR)),
    },
    {
      label: "Fit",
      name: "Fit all bars",
      testId: "chart-fit",
      run: () => chartRef.current?.timeScale().fitContent(),
    },
  ];
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Chart navigation">
      {buttons.map((b) => (
        <button
          key={b.testId}
          type="button"
          data-testid={b.testId}
          title={b.name}
          aria-label={b.name}
          onClick={b.run}
          className={navButton}
        >
          <span aria-hidden="true">{b.label}</span>
        </button>
      ))}
    </div>
  );
}
