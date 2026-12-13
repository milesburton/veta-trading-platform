import { useSignal } from "@preact/signals-react";
import { ExchangeBadge, useExchangeStatus } from "@veta/frontend/components/ExchangeBadge.tsx";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useChannelOut } from "@veta/frontend/hooks/useChannelOut.ts";
import { useColumnLayout } from "@veta/frontend/hooks/useColumnLayout.ts";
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
import { memo, useEffect, useMemo, useRef } from "react";
import { List, useListRef } from "react-window";
import type { ContextMenuEntry } from "./ContextMenu.tsx";
import { ContextMenu } from "./ContextMenu.tsx";
import { CHANNEL_COLOURS } from "./dashboard/panelRegistry.ts";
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

function PriceFlash({ value, asset }: { value: number; asset: string }) {
  const prevRef = useRef<number | null>(null);
  const flashClass = useSignal("");

  useEffect(() => {
    if (prevRef.current === null) {
      prevRef.current = value;
      return;
    }
    const dir =
      value > prevRef.current ? "flash-green" : value < prevRef.current ? "flash-red" : "";
    prevRef.current = value;
    if (!dir) return;
    flashClass.value = dir;
    const t = setTimeout(() => {
      flashClass.value = "";
    }, 400);
    return () => clearTimeout(t);
  }, [value, flashClass]);

  const colorClass =
    flashClass.value === "flash-green"
      ? "text-emerald-400"
      : flashClass.value === "flash-red"
        ? "text-red-400"
        : "text-primary";

  return (
    <span className={`tabular-nums transition-colors duration-300 ${colorClass}`}>
      {formatPrice(asset, value)}
    </span>
  );
}

function Sparkline({ data }: { data: number[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length < 2) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const isUp = data[data.length - 1] >= data[0];
    ctx.strokeStyle = isUp ? COLOR.UP : COLOR.DOWN;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((data[i] - min) / range) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [data]);
  return <canvas ref={canvasRef} width={60} height={28} className="block" />;
}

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
  const broadcast = useChannelOut();
  const channelIn = useChannelIn();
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
  const resizeDragKey = useSignal<string | null>(null);
  const resizeStartX = useRef(0);
  const resizeStartW = useRef(0);

  const search = useSignal("");
  const sectorFilter = useSignal("All");
  const localSelected = useSignal<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useListRef(null);
  const scrollPending = useRef(false);
  const listHeight = useSignal(400);
  const ctxMenu = useSignal<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);

  function startColResize(e: React.MouseEvent, key: string) {
    e.preventDefault();
    resizeDragKey.value = key;
    resizeStartX.current = e.clientX;
    resizeStartW.current = getWidth(key);

    function onMove(me: MouseEvent) {
      const newW = Math.max(40, resizeStartW.current + me.clientX - resizeStartX.current);
      onResize(resizeDragKey.value ?? key, newW);
    }
    function onUp() {
      resizeDragKey.value = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  const sectors = useMemo(
    () => ["All", ...Array.from(new Set(assets.map((a) => a.sector))).sort()],
    [assets]
  );

  const filtered = useMemo(
    () =>
      assets.filter((a) => {
        const matchSearch =
          a.symbol.toLowerCase().includes(search.value.toLowerCase()) ||
          a.sector.toLowerCase().includes(search.value.toLowerCase());
        const matchSector = sectorFilter.value === "All" || a.sector === sectorFilter.value;
        return matchSearch && matchSector;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, search.value, sectorFilter.value]
  );

  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      listHeight.value = entries[0].contentRect.height;
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [listHeight]);

  const incomingAsset = channelIn.selectedAsset;

  // oxlint-disable react/exhaustive-deps -- localSelected, search and sectorFilter are stable signal refs
  useEffect(() => {
    if (!incomingAsset || incomingAsset === localSelected.value) return;
    const target = assets.find((a) => a.symbol === incomingAsset);
    if (!target) return;
    const visible = filtered.some((a) => a.symbol === incomingAsset);
    if (!visible) {
      search.value = "";
      sectorFilter.value = "All";
    }
    localSelected.value = incomingAsset;
    scrollPending.current = true;
  }, [incomingAsset, assets]);
  // oxlint-enable react/exhaustive-deps

  useEffect(() => {
    if (!scrollPending.current) return;
    const index = filtered.findIndex((a) => a.symbol === localSelected.value);
    if (index < 0) return;
    scrollPending.current = false;
    listRef.current?.scrollToRow({ index, align: "smart" });
  }, [filtered, listRef, localSelected.value]);

  function onSelectAsset(symbol: string | null) {
    localSelected.value = symbol;
    broadcast({ selectedAsset: symbol });
  }

  function handleRowContextMenu(e: React.MouseEvent, symbol: string) {
    e.preventDefault();
    e.stopPropagation();
    const price = prices[symbol] ?? 0;
    const book = orderBook[symbol];
    const ask = book?.asks[0]?.price ?? price * 1.0005;
    const items: ContextMenuEntry[] = [
      {
        label: localSelected.value === symbol ? "Deselect" : "Select asset",
        icon: "↗",
        onClick: () => onSelectAsset(localSelected.value === symbol ? null : symbol),
      },
      { separator: true, label: symbol },
      {
        label: `View in order ticket (ask ${price > 0 ? ask.toFixed(2) : "n/a"})`,
        icon: "▲",
        title: "Select this asset so it loads in the linked Order Ticket",
        onClick: () => {
          onSelectAsset(symbol);
        },
      },
      {
        label: "View chart & depth",
        icon: "≡",
        title: "Select this asset to load it in linked Chart and Market Depth panels",
        onClick: () => {
          onSelectAsset(symbol);
        },
      },
      { separator: true },
      {
        label: "Copy symbol",
        icon: "⎘",
        onClick: () => navigator.clipboard.writeText(symbol),
      },
    ];
    ctxMenu.value = { x: e.clientX, y: e.clientY, items };
  }

  // oxlint-disable react/exhaustive-deps -- localSelected and broadcast are stable signal/callback refs
  useEffect(() => {
    if (localSelected.value !== null) return;
    const first = assets[0];
    if (first && prices[first.symbol]) {
      localSelected.value = first.symbol;
      broadcast({ selectedAsset: first.symbol });
    }
  }, [assets, prices]);
  // oxlint-enable react/exhaustive-deps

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
        <div className="flex-1 text-right pr-2 py-1.5">Trend</div>
      </div>

      <div ref={containerRef} className="flex-1 overflow-hidden" data-testid="ladder-table">
        <List<RowData>
          listRef={listRef}
          rowComponent={Row as Parameters<typeof List<RowData>>[0]["rowComponent"]}
          rowCount={filtered.length}
          rowHeight={ROW_HEIGHT}
          rowProps={rowData}
          overscanCount={5}
          style={{ height: `${listHeight.value}px` }}
        />
      </div>
    </div>
  );
}
