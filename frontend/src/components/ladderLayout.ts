export type LadderView = "auto" | "list" | "tiles";

export const LADDER_VIEWS: { value: LadderView; label: string; title: string }[] = [
  { value: "auto", label: "Auto", title: "Tiles when every symbol fits, otherwise the list" },
  { value: "list", label: "List", title: "Always show the tabular ladder" },
  { value: "tiles", label: "Tiles", title: "Always show tiles with activity graphs" },
];

export const MIN_TILE = 112;

export interface TileGrid {
  columns: number;
  size: number;
  rows: number;
  fits: boolean;
}

/** Square tiles of at least MIN_TILE filling the width; `fits` when every tile shows at once. */
export function tileGrid(width: number, height: number, count: number): TileGrid {
  const columns = Math.max(1, Math.floor(width / MIN_TILE));
  const size = Math.floor(width / columns);
  const rows = Math.ceil(count / columns);
  const measured = count > 0 && size >= MIN_TILE;
  return { columns, size, rows, fits: measured && rows * size <= height };
}

export function showTiles(view: LadderView, grid: TileGrid): boolean {
  return view === "tiles" || (view === "auto" && grid.fits);
}

/** Assets matching the search text (symbol or sector) and the sector filter ("All" for any). */
export function filterAssets<T extends { symbol: string; sector: string }>(
  assets: T[],
  search: string,
  sector: string
): T[] {
  const q = search.toLowerCase();
  const matches = (a: T) =>
    a.symbol.toLowerCase().includes(q) || a.sector.toLowerCase().includes(q);
  return assets.filter((a) => (sector === "All" || a.sector === sector) && matches(a));
}
