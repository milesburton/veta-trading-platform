import { MIN_TILE, showTiles, tileGrid } from "@veta/frontend/components/ladderLayout";
import { describe, expect, it } from "vite-plus/test";

describe("tileGrid", () => {
  it("fills the width with square tiles of at least MIN_TILE", () => {
    const g = tileGrid(500, 1000, 10);
    expect(g.columns).toBe(Math.floor(500 / MIN_TILE));
    expect(g.size).toBeGreaterThanOrEqual(MIN_TILE);
    expect(g.rows).toBe(Math.ceil(10 / g.columns));
  });

  it("fits only when every row shows at once", () => {
    expect(tileGrid(500, 1000, 10).fits).toBe(true);
    expect(tileGrid(500, 200, 10).fits).toBe(false);
  });

  it("never fits before the panel is measured or with no symbols", () => {
    expect(tileGrid(0, 0, 4).fits).toBe(false);
    expect(tileGrid(500, 1000, 0).fits).toBe(false);
  });
});

describe("showTiles", () => {
  const fits = tileGrid(500, 1000, 4);
  const overflows = tileGrid(500, 100, 40);

  it("auto switches to tiles only when everything fits", () => {
    expect(showTiles("auto", fits)).toBe(true);
    expect(showTiles("auto", overflows)).toBe(false);
  });

  it("an explicit choice wins over the fit", () => {
    expect(showTiles("list", fits)).toBe(false);
    expect(showTiles("tiles", overflows)).toBe(true);
  });
});
