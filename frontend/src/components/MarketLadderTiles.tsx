import { COLOR } from "@veta/frontend/tokens.ts";
import type { AssetDef, MarketPrices, PriceHistory } from "@veta/frontend/types.ts";
import { formatPrice } from "@veta/frontend/utils/formatPrice.ts";
import { memo } from "react";
import type { ListImperativeAPI } from "react-window";
import { List } from "react-window";
import { PriceFlash, Sparkline } from "./LadderCells.tsx";
import type { TileGrid } from "./ladderLayout.ts";

export interface TileData {
  filtered: AssetDef[];
  prices: MarketPrices;
  priceHistory: PriceHistory;
  selectedAsset: string | null;
  channelHex: string | null;
  grid: TileGrid;
  onSelectAsset: (symbol: string | null) => void;
  onContextMenu: (e: React.MouseEvent, symbol: string) => void;
}

function changeOf(price: number, history: number[]): number {
  const open = history[0] ?? price;
  return open > 0 ? ((price - open) / open) * 100 : 0;
}

// Tint strength grows with the move, full at ±3%.
function tint(changePct: number): string {
  const alpha = Math.min(Math.abs(changePct) / 3, 1) * 0.22;
  const rgb = changePct >= 0 ? "16,185,129" : "239,68,68";
  return `rgba(${rgb},${alpha.toFixed(3)})`;
}

function signed(changePct: number): string {
  return `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`;
}

interface TileProps extends Omit<TileData, "filtered" | "grid"> {
  asset: AssetDef;
  size: number;
}

const SELECTED_STYLE = {
  true: { title: "Click again to deselect", className: "border-2" },
  false: {
    title: "Click to select and view in chart",
    className: "border-panel hover:border-divider",
  },
} as const;

function TileFace({
  asset,
  price,
  history,
  changePct,
  size,
}: {
  asset: AssetDef;
  price: number;
  history: number[];
  changePct: number;
  size: number;
}) {
  const live = price > 0;
  return (
    <>
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate font-semibold text-primary">{asset.symbol}</span>
        <span
          className={`tabular-nums text-[10px] ${changePct >= 0 ? "text-emerald-400" : "text-red-400"}`}
        >
          {live ? signed(changePct) : "n/a"}
        </span>
      </div>
      <div className="text-sm">
        {live ? <PriceFlash value={price} asset={asset.symbol} /> : "n/a"}
      </div>
      <TileGraph asset={asset} history={history} size={size} />
    </>
  );
}

function TileGraph({ asset, history, size }: { asset: AssetDef; history: number[]; size: number }) {
  if (history.length < 2)
    return <div className="text-muted text-[9px] truncate">{asset.sector}</div>;
  return <Sparkline data={history.slice(-60)} width={size - 16} height={Math.round(size * 0.32)} />;
}

function priceLabel(symbol: string, price: number): string {
  return price > 0 ? formatPrice(symbol, price) : "unavailable";
}

function Tile({
  asset,
  size,
  prices,
  priceHistory,
  selectedAsset,
  channelHex,
  onSelectAsset,
  onContextMenu,
}: TileProps) {
  const price = prices[asset.symbol] ?? 0;
  const history = priceHistory[asset.symbol] ?? [];
  const changePct = changeOf(price, history);
  const isSelected = selectedAsset === asset.symbol;
  const look = SELECTED_STYLE[`${isSelected}`];

  return (
    <button
      type="button"
      data-testid={`asset-tile-${asset.symbol}`}
      aria-pressed={isSelected}
      aria-label={`${asset.symbol}, ${asset.sector}. Last ${priceLabel(asset.symbol, price)}, change ${signed(changePct)}.`}
      title={look.title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSelectAsset(isSelected ? null : asset.symbol)}
      onContextMenu={(e) => onContextMenu(e, asset.symbol)}
      style={{
        width: size - 4,
        height: size - 4,
        background: tint(changePct),
        borderColor: isSelected ? (channelHex ?? COLOR.UP) : undefined,
      }}
      className={`m-0.5 flex flex-col justify-between rounded border p-1.5 text-left text-xs cursor-pointer transition-colors ${look.className}`}
    >
      <TileFace asset={asset} price={price} history={history} changePct={changePct} size={size} />
    </button>
  );
}

interface TileRowProps extends TileData {
  index: number;
  style: React.CSSProperties;
}

const TileRow = memo(function TileRow({ index, style, filtered, grid, ...rest }: TileRowProps) {
  const start = index * grid.columns;
  const assets = filtered.slice(start, start + grid.columns);
  return (
    <div style={style} className="flex">
      {assets.map((asset) => (
        <Tile key={asset.symbol} asset={asset} size={grid.size} {...rest} />
      ))}
    </div>
  );
});

export function MarketLadderTiles({
  data,
  height,
  listRef,
}: {
  data: TileData;
  height: number;
  listRef: React.Ref<ListImperativeAPI>;
}) {
  return (
    <div data-testid="ladder-tiles" className="h-full">
      <List<TileData>
        listRef={listRef}
        rowComponent={TileRow as Parameters<typeof List<TileData>>[0]["rowComponent"]}
        rowCount={data.grid.rows}
        rowHeight={data.grid.size}
        rowProps={data}
        overscanCount={2}
        style={{ height: `${height}px` }}
      />
    </div>
  );
}
