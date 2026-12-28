import { describe, expect, it } from "vitest";
import { contrastRatio, readableTextOn, relativeLuminance, rgbCss } from "../contrast.ts";

describe("contrast", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrastRatio([255, 255, 255], [118, 118, 118])).toBeCloseTo(4.54, 2);
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 5);
  });

  it("is symmetric", () => {
    expect(contrastRatio([20, 30, 40], [200, 210, 220])).toBe(
      contrastRatio([200, 210, 220], [20, 30, 40])
    );
  });

  it("picks the readable text colour for a fill", () => {
    expect(readableTextOn([59, 130, 246])).toBe("#000000");
    expect(readableTextOn([30, 41, 59])).toBe("#ffffff");
    expect(readableTextOn([250, 250, 250])).toBe("#000000");
  });

  it("always reaches AA whichever text colour it picks", () => {
    const fills: [number, number, number][] = [];
    for (let r = 0; r <= 255; r += 51)
      for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) fills.push([r, g, b]);
    const worst = Math.min(
      ...fills.map((f) =>
        contrastRatio(f, readableTextOn(f) === "#ffffff" ? [255, 255, 255] : [0, 0, 0])
      )
    );
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });

  it("formats a CSS colour", () => {
    expect(rgbCss([1, 2, 3])).toBe("rgb(1,2,3)");
  });
});
