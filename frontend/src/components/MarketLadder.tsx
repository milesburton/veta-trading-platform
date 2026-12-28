import { useSignal } from "@preact/signals-react";
import { ExchangeBadge, useExchangeStatus } from "@veta/frontend/components/ExchangeBadge.tsx";
import { ColumnSettingsButton } from "@veta/frontend/components/grid/ColumnSettingsButton.tsx";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import { useColumnLayout } from "@veta/frontend/hooks/useColumnLayout.ts";
import { useColumnResize } from "@veta/frontend/hooks/useColumnResize.ts";
import { useElementSize } from "@veta/frontend/hooks/useElementSize.ts";
import { useLadderSelection } from "@veta/frontend/hooks/useLadderSelection.ts";
import { useTabSetting } from "@veta/frontend/hooks/useTabSetting.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { COLOR } from "@veta/frontend/tokens.ts";
import type {
  AssetDef,
  MarketPrices,
  OrderBookSnapshot,
  PriceHistory,
} from "@veta/frontend/types.ts";
import type { ColDef } from "@veta/frontend/types/gridPrefs.ts";
import { formatPrice } from "@veta/frontend/utils/formatPrice.ts";
import { memo, useMemo } from "react";
import { List, useListRef } from "react-window";
import type { ContextMenuEntry } from "./ContextMenu.tsx";
import { ContextMenu } from "./ContextMenu.tsx";
import { CHANNEL_COLOURS } from "./dashboard/panelRegistry.ts";
import { PriceFlash, Sparkline } from "./LadderCells.tsx";
import {
  filterAssets,
  LADDER_VIEWS,
  type LadderView,
  showTiles,
  tileGrid,
} from "./ladderLayout.ts";
import { MarketLadderTiles, type TileData } from "./MarketLadderTiles.tsx";
import { PopOutButton } from "./PopOutButton.tsx";
import { SignalIndicator } from "./SignalIndicator.tsx";

const ROW_HEIGHT = 48;

const LADDER_COLS: ColDef[] = [
  {
    key: "symbol",
    label: "Symbol",
    type: "string",
    defaultWidth: 90,
    minWidth: 60,
  },
  {
    key: "bid",
    label: "Bid",
    type: "number",
    defaultWidth: 64,
    minWidth: 40,
    align: "right",
  },
  {
    key: "ask",
    label: "Ask",
    type: "number",
    defaultWidth: 64,
    minWidth: 40,
    align: "right",
  },
  {
    key: "last",
    label: "Last",
    type: "number",
    defaultWidth: 64,
    minWidth: 40,
    align: "right",
  },
  {
    key: "change",
    label: "Δ%",
    type: "number",
    defaultWidth: 56,
    minWidth: 40,
    align: "right",
  },
];

interface RowData {
  filtered: AssetDef[];
  prices: MarketPrices;
  priceHistory: PriceHistory;
  orderBook: Record<string, OrderBookSnapshot>;
  selectedAsset: string | null;
  channelHex: string | null;
  colWidths: Record<string, number>;
  onSelectAsset: (symbol: string | null) => void;
  onContextMenu: (e: React.MouseEvent, symbol: string) => void;
}

interface RowComponentProps extends RowData {
  ariaAttributes: {
    "aria-posinset": number;
    "aria-setsize": number;
    role: "listitem";
  };
  index: number;
  style: React.CSSProperties;
  onContextMenu: (e: React.MouseEvent, symbol: string) => void;
  colWidths: Record<string, number>;
}

const Row = memo(function Row({
  index,
  style,
  filtered,
  prices,
  priceHistory,
  orderBook,
  selectedAsset,
  channelHex,
  colWidths,
  onSelectAsset,
  onContextMenu,
  ariaAttributes,
}: RowComponentProps) {
  const asset = filtered[index];
  const exchange = useExchangeStatus(asset?.symbol ?? "");
  if (!asset) return null;

  const price = prices[asset.symbol] ?? 0;
  const history = priceHistory[asset.symbol] ?? [];
  const open = history[0] ?? price;
  const changePct = open > 0 ? ((price - open) / open) * 100 : 0;

  const book = orderBook[asset.symbol];
  const bid = book?.bids[0]?.price ?? price * (1 - 0.0005);
  const ask = book?.asks[0]?.price ?? price * (1 + 0.0005);
  const spreadBps = price > 0 ? ((ask - bid) / price) * 10_000 : 0;
  const changePos = changePct >= 0;
  const isSelected = selectedAsset === asset.symbol;

  function handleSelect() {
    onSelectAsset(isSelected ? null : asset.symbol);
  }

  const accentColour = isSelected ? (channelHex ?? COLOR.UP) : undefined;

  return (
    <div {...ariaAttributes} style={style}>
      <button
        type="button"
        data-testid={`asset-row-${asset.symbol}`}
        style={{
          width: "100%",
          height: "100%",
          borderLeft: isSelected ? `3px solid ${accentColour}` : "3px solid transparent",
        }}
        className={`flex items-center border-b border-panel/40 cursor-pointer transition-colors text-xs bg-transparent text-left ${
          isSelected ? "bg-panel/60" : "hover:bg-panel/30"
        }`}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        onClick={handleSelect}
        onContextMenu={(e) => onContextMenu(e, asset.symbol)}
        aria-pressed={isSelected}
        aria-label={`${asset.symbol}, ${asset.sector}.${
          exchange ? ` ${exchange.label} market ${exchange.isOpen ? "open" : "closed"}.` : ""
        } Bid ${
          price > 0 ? formatPrice(asset.symbol, bid) : "unavailable"
        }, Ask ${price > 0 ? formatPrice(asset.symbol, ask) : "unavailable"}, Last ${
          price > 0 ? formatPrice(asset.symbol, price) : "unavailable"
        }, change ${
          price > 0 ? `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%` : "unavailable"
        }. ${isSelected ? "Selected, click to deselect" : "Click to select and view in chart"}`}
        title={
          isSelected
            ? "Click again to deselect"
            : "Click to select and view in chart, order ticket, and market depth"
        }
      >
        <div style={{ width: colWidths.symbol ?? 90 }} className="px-3 flex-shrink-0">
          <div
            className="font-semibold leading-tight flex items-center gap-1"
            style={{
              color: isSelected ? (accentColour ?? COLOR.UP) : "rgb(var(--gray-200))",
            }}
          >
            {asset.symbol}
            <ExchangeBadge symbol={asset.symbol} />
            <SignalIndicator symbol={asset.symbol} />
          </div>
          <div className="text-muted text-[9px] leading-tight truncate">{asset.sector}</div>
          {asset.beta !== undefined && (
            <div className="text-muted text-[9px] leading-tight">
              β{asset.beta.toFixed(2)}
              {asset.marketCapB !== undefined && (
                <span className="ml-1">
                  {asset.marketCapB >= 1000
                    ? `${(asset.marketCapB / 1000).toFixed(1)}T`
                    : `${asset.marketCapB.toFixed(0)}B`}
                </span>
              )}
            </div>
          )}
        </div>
        <div style={{ width: colWidths.bid ?? 64 }} className="text-right px-2 flex-shrink-0">
          <div className="text-sky-400 tabular-nums text-[10px]">
            {price > 0 ? formatPrice(asset.symbol, bid) : "n/a"}
          </div>
          {price > 0 && (
            <div className="text-divider text-[9px] tabular-nums">{spreadBps.toFixed(1)}bp</div>
          )}
        </div>
        <div
          style={{ width: colWidths.ask ?? 64 }}
          className="text-right px-2 text-red-400 tabular-nums flex-shrink-0"
        >
          {price > 0 ? formatPrice(asset.symbol, ask) : "n/a"}
        </div>
        <div style={{ width: colWidths.last ?? 64 }} className="text-right px-2 flex-shrink-0">
          {price > 0 ? (
            <PriceFlash value={price} asset={asset.symbol} />
          ) : (
            <span className="text-subtle">n/a</span>
          )}
        </div>
        <div
          style={{ width: colWidths.change ?? 56 }}
          className={`text-right px-2 tabular-nums flex-shrink-0 ${
            changePos ? "text-emerald-400" : "text-red-400"
          }`}
        >
          {price > 0 ? `${changePos ? "+" : ""}${changePct.toFixed(2)}%` : "n/a"}
        </div>
        <div className="flex-1 flex items-center justify-end pr-2 gap-1.5">
          {isSelected && accentColour && (
            <span
              className="text-[8px] font-mono font-bold px-1 py-0.5 rounded leading-none"
              style={{
                color: accentColour,
                backgroundColor: `${accentColour}22`,
                border: `1px solid ${accentColour}55`,
              }}
            >
              → {channelHex ? "linked" : "ch"}
            </span>
          )}
          {history.length > 1 ? <Sparkline data={history.slice(-30)} /> : null}
        </div>
      </button>
    </div>
  );
});

export function MarketLadder() {
  const { outgoing } = useChannelContext();
  const channelHex = outgoing !== null ? (CHANNEL_COLOURS[outgoing]?.hex ?? null) : null;
  const assets = useAppSelector((s) => s.market.assets);
  const prices = useAppSelector((s) => s.market.prices);
  const priceHistory = useAppSelector((s) => s.market.priceHistory);
  const orderBook = useAppSelector((s) => s.market.orderBook);

  const { getWidth, onResize } = useColumnLayout("marketLadder", LADDER_COLS);
  const colWidths = useMemo(
    () => Object.fromEntries(LADDER_COLS.map((c) => [c.key, getWidth(c.key)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getWidth]
  );
  const startColResize = useColumnResize(getWidth, onResize);

  const search = useSignal("");
  const sectorFilter = useSignal("All");
  const listRef = useListRef(null);
  const bodySize = useElementSize();
  const listBox = useElementSize();
  const [view, setView] = useTabSetting<LadderView>("ladderView", "auto");
  const ctxMenu = useSignal<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);

  const sectors = useMemo(
    () => ["All", ...Array.from(new Set(assets.map((a) => a.sector))).sort()],
    [assets]
  );

  const filtered = useMemo(
    () => filterAssets(assets, search.value, sectorFilter.value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, search.value, sectorFilter.value]
  );

  const grid = tileGrid(bodySize.width, bodySize.height, filtered.length);
  const tiles = showTiles(view, grid);

  const { selected: localSelected, select: onSelectAsset } = useLadderSelection({
    assets,
    filtered,
    prices,
    search,
    sectorFilter,
    listRef,
    perRow: tiles ? grid.columns : 1,
  });

  function handleRowContextMenu(e: React.MouseEvent, symbol: string) {
    e.preventDefault();
    e.stopPropagation();
    const items = ladderMenuItems(symbol, prices[symbol] ?? 0, orderBook[symbol], {
      selected: localSelected.value === symbol,
      onSelectAsset,
    });
    ctxMenu.value = { x: e.clientX, y: e.clientY, items };
  }

  const rowData: RowData = {
    filtered,
    prices,
    priceHistory,
    orderBook,
    selectedAsset: localSelected.value,
    channelHex,
    colWidths,
    onSelectAsset,
    onContextMenu: handleRowContextMenu,
  };

  const tileData: TileData = {
    filtered,
    prices,
    priceHistory,
    selectedAsset: localSelected.value,
    channelHex,
    grid,
    onSelectAsset,
    onContextMenu: handleRowContextMenu,
  };

  return (
    <div className="flex flex-col h-full" data-testid="market-ladder-panel">
      {ctxMenu.value && (
        <ContextMenu
          items={ctxMenu.value.items}
          x={ctxMenu.value.x}
          y={ctxMenu.value.y}
          onClose={() => {
            ctxMenu.value = null;
          }}
        />
      )}
      <div className="px-2 py-1.5 border-b border-panel flex gap-1.5 items-center">
        <PopOutButton panelId="market-ladder" />
        <LadderViewSwitch view={view} tiles={tiles} onChange={setView} />
        <span className="text-muted text-[10px] tabular-nums ml-auto">
          {filtered.length}/{assets.length}
        </span>
      </div>

      <div className="px-2 py-1.5 border-b border-panel flex gap-1.5">
        <input
          type="search"
          aria-label="Search by symbol or sector"
          placeholder="Search symbol or sector…"
          value={search.value}
          onChange={(e) => {
            search.value = e.target.value;
          }}
          className="flex-1 bg-panel border border-divider text-primary text-xs rounded px-2 py-1 focus:outline-none focus:border-emerald-500 min-w-0"
        />
        <select
          aria-label="Filter by sector"
          title="Filter assets by sector"
          value={sectorFilter.value}
          onChange={(e) => {
            sectorFilter.value = e.target.value;
          }}
          className="bg-panel border border-divider text-label text-xs rounded px-1.5 py-1 focus:outline-none focus:border-emerald-500"
        >
          {sectors.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <LadderBody
        bodyRef={bodySize.ref}
        tiles={tiles}
        tileView={<MarketLadderTiles data={tileData} height={bodySize.height} listRef={listRef} />}
        table={
          <>
            <div className="flex text-xs text-muted border-b border-panel bg-page select-none">
              {LADDER_COLS.map((col) => (
                <div
                  key={col.key}
                  style={{
                    width: getWidth(col.key),
                    flexShrink: 0,
                    position: "relative",
                  }}
                  className={`px-2 py-1.5 ${col.align === "right" ? "text-right" : "text-left"}`}
                >
                  {col.label}
                  <div
                    className="resize-handle"
                    onMouseDown={(e) => startColResize(e, col.key)}
                    aria-hidden="true"
                  />
                </div>
              ))}
              <div className="flex-1 flex items-center justify-end gap-1 pr-1 py-1">
                Trend
                <ColumnSettingsButton
                  title="Market ladder columns"
                  cols={LADDER_COLS}
                  getWidth={getWidth}
                  onResize={onResize}
                />
              </div>
            </div>

            <div ref={listBox.ref} className="flex-1 overflow-hidden" data-testid="ladder-table">
              <List<RowData>
                listRef={listRef}
                rowComponent={Row as Parameters<typeof List<RowData>>[0]["rowComponent"]}
                rowCount={filtered.length}
                rowHeight={ROW_HEIGHT}
                rowProps={rowData}
                overscanCount={5}
                style={{ height: `${listBox.height || 400}px` }}
              />
            </div>
          </>
        }
      />
    </div>
  );
}

function ladderMenuItems(
  symbol: string,
  price: number,
  book: OrderBookSnapshot | undefined,
  { selected, onSelectAsset }: { selected: boolean; onSelectAsset: (s: string | null) => void }
): ContextMenuEntry[] {
  const ask = book?.asks[0]?.price ?? price * 1.0005;
  return [
    {
      label: selected ? "Deselect" : "Select asset",
      icon: "↗",
      onClick: () => onSelectAsset(selected ? null : symbol),
    },
    { separator: true, label: symbol },
    {
      label: `View in order ticket (ask ${price > 0 ? ask.toFixed(2) : "n/a"})`,
      icon: "▲",
      title: "Select this asset so it loads in the linked Order Ticket",
      onClick: () => onSelectAsset(symbol),
    },
    {
      label: "View chart & depth",
      icon: "≡",
      title: "Select this asset to load it in linked Chart and Market Depth panels",
      onClick: () => onSelectAsset(symbol),
    },
    { separator: true },
    {
      label: "Copy symbol",
      icon: "⎘",
      onClick: () => navigator.clipboard.writeText(symbol),
    },
  ];
}

function LadderBody({
  bodyRef,
  tiles,
  tileView,
  table,
}: {
  bodyRef: (el: HTMLElement | null) => void;
  tiles: boolean;
  tileView: React.ReactNode;
  table: React.ReactNode;
}) {
  return (
    <div
      ref={bodyRef}
      className="flex-1 min-h-0 flex flex-col"
      data-ladder-view={tiles ? "tiles" : "list"}
    >
      {tiles ? tileView : table}
    </div>
  );
}

function LadderViewSwitch({
  view,
  tiles,
  onChange,
}: {
  view: LadderView;
  tiles: boolean;
  onChange: (v: LadderView) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Ladder view" className="flex rounded border border-divider">
      {LADDER_VIEWS.map((v) => (
        <button
          key={v.value}
          type="button"
          role="radio"
          aria-checked={view === v.value}
          title={v.value === "auto" ? `${v.title} (now ${tiles ? "tiles" : "list"})` : v.title}
          data-testid={`ladder-view-${v.value}`}
          onClick={() => onChange(v.value)}
          className={`px-1.5 py-0.5 text-[10px] ${
            view === v.value ? "bg-panel text-primary" : "text-muted hover:text-label"
          }`}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
