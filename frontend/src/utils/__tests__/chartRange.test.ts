import { describe, expect, it } from "vitest";
import { PAN_FRACTION, panRange, ZOOM_FACTOR, zoomRange } from "../chartRange.ts";

describe("chartRange", () => {
  it("pans back and forward by a quarter of the visible span", () => {
    expect(panRange({ from: 0, to: 100 }, -PAN_FRACTION)).toEqual({ from: -25, to: 75 });
    expect(panRange({ from: 0, to: 100 }, PAN_FRACTION)).toEqual({ from: 25, to: 125 });
  });

  it("zooms about the latest bar", () => {
    expect(zoomRange({ from: 0, to: 100 }, ZOOM_FACTOR)).toEqual({ from: 25, to: 100 });
    expect(zoomRange({ from: 25, to: 100 }, 1 / ZOOM_FACTOR)).toEqual({ from: 0, to: 100 });
  });

  it("keeps at least five bars in view", () => {
    expect(zoomRange({ from: 94, to: 100 }, ZOOM_FACTOR)).toEqual({ from: 95, to: 100 });
  });
});
