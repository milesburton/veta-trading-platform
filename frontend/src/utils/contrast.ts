// WCAG 2.1 contrast maths (1.4.3, 1.4.11). Used where a colour is computed at
// run time, such as heat cells, so the text on it can be chosen to stay readable.

export type Rgb = readonly [number, number, number];

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = ([r, g, b]: Rgb): number =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

export const contrastRatio = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Black or white, whichever contrasts more with the fill: always 4.58:1 or more. */
export const readableTextOn = (fill: Rgb): "#ffffff" | "#000000" =>
  contrastRatio(fill, WHITE) >= contrastRatio(fill, BLACK) ? "#ffffff" : "#000000";

export const rgbCss = ([r, g, b]: Rgb): string => `rgb(${r},${g},${b})`;
