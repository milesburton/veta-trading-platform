/** A chart's visible span in bar indexes, as lightweight-charts' logical range gives it. */
export interface BarRange {
  from: number;
  to: number;
}

/** Share of the visible span one Earlier/Later press moves the chart by. */
export const PAN_FRACTION = 0.25;
/** How much one Zoom in press narrows the span (Zoom out widens by the inverse). */
export const ZOOM_FACTOR = 0.75;
const MIN_BARS = 5;

/** Shift the range by `fraction` of its width: negative goes back in time. */
export function panRange(range: BarRange, fraction: number): BarRange {
  const shift = (range.to - range.from) * fraction;
  return { from: range.from + shift, to: range.to + shift };
}

/** Scale the range about its right-hand end, keeping at least five bars in view. */
export function zoomRange(range: BarRange, factor: number): BarRange {
  const width = Math.max(MIN_BARS, (range.to - range.from) * factor);
  return { from: range.to - width, to: range.to };
}
