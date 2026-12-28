import { useSignal } from "@preact/signals-react";
import { ExchangeBadge } from "@veta/frontend/components/ExchangeBadge.tsx";
import { Glyph } from "@veta/frontend/components/Glyph.tsx";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import { useChannelOut } from "@veta/frontend/hooks/useChannelOut.ts";
import { useColumnLayout } from "@veta/frontend/hooks/useColumnLayout.ts";
import { useContainerLimit, useGridQuery } from "@veta/frontend/hooks/useGridQuery.ts";
import {
  saveGridPrefs,
  setPivot,
  setShowSummary,
  setSort,
} from "@veta/frontend/store/gridPrefsSlice.ts";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  cancelOrdersThunk,
  holdOrdersThunk,
  orderPatched,
  unholdOrdersThunk,
} from "@veta/frontend/store/ordersSlice.ts";
import { selectOrderTicketWindowSize } from "@veta/frontend/store/uiSlice.ts";
import type { ChildOrder, OrderRecord } from "@veta/frontend/types.ts";
import { ORDER_STATUS_DESCRIPTIONS } from "@veta/frontend/types.ts";
import type { ColDef } from "@veta/frontend/types/gridPrefs.ts";
import { fillPct } from "@veta/frontend/utils/fillPct.ts";
import { formatTime } from "@veta/frontend/utils/format.ts";
import { applyCfRules } from "@veta/frontend/utils/gridFilter.ts";
import { keyActivate } from "@veta/frontend/utils/keyActivate.ts";
import { DEFAULT_PIVOT, type PivotPrefs } from "@veta/frontend/utils/orderPivot.ts";
import { orderSelection } from "@veta/frontend/utils/orderSelection.ts";
import { ORDER_STATUS_STYLES } from "@veta/frontend/utils/orderStatusStyles.ts";
import {
  openOrderTicketWindow,
  orderToTicketPrefill,
} from "@veta/frontend/utils/orderTicketWindow.ts";
import { Fragment, useEffect } from "react";
import type { ContextMenuEntry } from "./ContextMenu.tsx";
import { ContextMenu } from "./ContextMenu.tsx";
import { CHANNEL_COLOURS } from "./dashboard/panelRegistry.ts";
import { CfRuleEditor } from "./grid/CfRuleEditor.tsx";
import { ColumnSettingsButton } from "./grid/ColumnSettingsButton.tsx";
import { FilterBar } from "./grid/FilterBar.tsx";
import { OrderPivotControls, OrderPivotTable } from "./grid/OrderPivotTable.tsx";
import { OrderSummaryBar } from "./grid/OrderSummaryBar.tsx";
import { ResizableHeader } from "./grid/ResizableHeader.tsx";
import { PopOutButton } from "./PopOutButton.tsx";

const BLOTTER_COLS: ColDef[] = [
  { key: "submittedAt", label: "Time", type: "string", defaultWidth: 80 },
  { key: "id", label: "ID", type: "string", defaultWidth: 88 },
  { key: "asset", label: "Asset", type: "string", defaultWidth: 72 },
  {
    key: "side",
    label: "Side",
    type: "enum",
    options: ["BUY", "SELL"],
    defaultWidth: 52,
  },
  {
    key: "quantity",
    label: "Qty",
    type: "number",
    defaultWidth: 80,
    align: "right",
  },
  {
    key: "limitPrice",
    label: "Limit/Fill",
    type: "number",
    defaultWidth: 88,
    align: "right",
  },
  {
    key: "filled",
    label: "Progress",
    type: "number",
    defaultWidth: 96,
    align: "right",
  },
  {
    key: "strategy",
    label: "Strat/Venue",
    type: "enum",
    options: ["LIMIT", "TWAP", "POV", "VWAP"],
    defaultWidth: 88,
  },
  {
    key: "status",
    label: "Status",
    type: "enum",
    options: ["pending", "working", "filled", "expired", "rejected", "cancelled", "held"],
    defaultWidth: 80,
  },
  {
    key: "desk",
    label: "Desk",
    type: "enum",
    options: ["equity", "fi", "derivatives", "otc"],
    defaultWidth: 72,
  },
  {
    key: "marketType",
    label: "Mkt",
    type: "enum",
    options: ["lit", "dark", "otc"],
    defaultWidth: 48,
  },
  { key: "userId", label: "Booked By", type: "string", defaultWidth: 80 },
  { key: "counterparty", label: "Cpty", type: "string", defaultWidth: 64 },
  { key: "liquidityFlag", label: "Liq", type: "string", defaultWidth: 44 },
  {
    key: "commission",
    label: "Comm",
    type: "number",
    defaultWidth: 64,
    align: "right",
  },
  { key: "settlementDate", label: "Settle", type: "string", defaultWidth: 64 },
];

const BLOTTER_HEADER_TOOLTIPS: Partial<Record<ColDef["key"], string>> = {
  submittedAt: "Time the parent order was submitted",
  id: "Unique parent order identifier",
  asset: "Instrument symbol",
  side: "Order direction: BUY or SELL",
  quantity: "Requested order quantity",
  limitPrice: "Limit and average fill price",
  filled: "Filled quantity as a share of the order, from the journal",
  strategy: "Execution strategy and venue",
  status: "Current order lifecycle status",
  desk: "Desk responsible for the order",
  marketType: "Execution venue type",
  userId: "User who booked the order",
  counterparty: "Matched counterparty",
  liquidityFlag: "Liquidity marker",
  commission: "Estimated or charged commission",
  settlementDate: "Settlement date",
};

function formatPrice(asset: string, price: number) {
  return asset.includes("/") ? price.toFixed(4) : price.toFixed(2);
}

function avgFillPrice(children: ChildOrder[]): string {
  const filled = children.filter((c) => c.status === "filled" && c.filled > 0);
  if (filled.length === 0) return "n/a";
  const totalQty = filled.reduce((s, c) => s + c.filled, 0);
  const totalValue = filled.reduce((s, c) => s + (c.avgFillPrice ?? c.limitPrice) * c.filled, 0);
  return totalQty > 0 ? (totalValue / totalQty).toFixed(4) : "n/a";
}

function totalCommission(children: ChildOrder[]): string {
  const total = children.reduce((s, c) => s + (c.commissionUSD ?? 0), 0);
  if (total === 0) return "n/a";
  return `$${total.toFixed(2)}`;
}

export function OrderBlotter() {
  const {
    cfRules,
    showSummary = false,
    pivot: pivotPrefs = DEFAULT_PIVOT,
  } = useAppSelector((s) => s.gridPrefs.orderBlotter);
  const lastSubmittedOrderId = useAppSelector((s) => s.orders.lastSubmittedOrderId);
  const userRole = useAppSelector((s) => s.auth.user?.role);
  const userId = useAppSelector((s) => s.auth.user?.id);
  const orderTicketWindowSize = useAppSelector(selectOrderTicketWindowSize);
  const { containerRef, limit } = useContainerLimit();
  const {
    rows: displayOrders,
    total,
    isLoading,
    summary,
    pivot,
  } = useGridQuery<OrderRecord>("orderBlotter", 0, limit, {
    ...(showSummary || pivotPrefs.enabled ? { summary: true } : {}),
    ...(pivotPrefs.enabled
      ? {
          pivot: {
            rowField: pivotPrefs.rowField,
            columnField: pivotPrefs.columnField,
          },
        }
      : {}),
  });
  const selectedOrderId = useSignal<string | null>(null);
  const selectedIds = useSignal<Set<string>>(new Set());
  const lastClickedId = useSignal<string | null>(null);
  const userPinnedId = useSignal<string | null>(null);
  const showCfEditor = useSignal(false);
  const filterField = useSignal<string | null>(null);
  const dragKey = useSignal<string | null>(null);
  const broadcast = useChannelOut();
  const dispatch = useAppDispatch();
  const ctxMenu = useSignal<{
    x: number;
    y: number;
    items: ContextMenuEntry[];
  } | null>(null);
  const { outgoing } = useChannelContext();
  const channelColour = outgoing !== null ? (CHANNEL_COLOURS[outgoing]?.hex ?? null) : null;

  const { orderedCols, getWidth, getStickyProps, onResize, onReorder, onToggleFreeze } =
    useColumnLayout("orderBlotter", BLOTTER_COLS);

  const BLOTTER_FIELDS = BLOTTER_COLS.map(({ key, label, type, options }) => ({
    key,
    label,
    type,
    options,
  }));

  const topOrderId = displayOrders[0]?.id ?? null;

  useEffect(() => {
    if (topOrderId === null) return;
    if (
      selectedOrderId.value === null ||
      (topOrderId !== selectedOrderId.value && userPinnedId.value === null)
    ) {
      selectedOrderId.value = topOrderId;
      broadcast({ selectedOrderId: topOrderId });
    }
  }, [topOrderId, broadcast, selectedOrderId, userPinnedId]);

  useEffect(() => {
    if (!lastSubmittedOrderId) return;
    selectedOrderId.value = lastSubmittedOrderId;
    userPinnedId.value = null;
    broadcast({ selectedOrderId: lastSubmittedOrderId });
  }, [lastSubmittedOrderId, broadcast, selectedOrderId, userPinnedId]);

  function updatePivot(next: PivotPrefs) {
    selectedIds.value = new Set();
    dispatch(setPivot({ gridId: "orderBlotter", pivot: next }));
    dispatch(saveGridPrefs());
  }

  function toggleSummary() {
    dispatch(setShowSummary({ gridId: "orderBlotter", show: !showSummary }));
    dispatch(saveGridPrefs());
  }

  function selectOrder(id: string, e?: React.MouseEvent) {
    if (e?.shiftKey && lastClickedId.value) {
      const ids = displayOrders.map((o) => o.id);
      const from = ids.indexOf(lastClickedId.value);
      const to = ids.indexOf(id);
      if (from !== -1 && to !== -1) {
        const [lo, hi] = from < to ? [from, to] : [to, from];
        const next = new Set(selectedIds.value);
        for (let i = lo; i <= hi; i++) next.add(ids[i]);
        selectedIds.value = next;
      }
    } else if (e?.ctrlKey || e?.metaKey) {
      const next = new Set(selectedIds.value);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      selectedIds.value = next;
    } else {
      selectedIds.value = new Set([id]);
    }
    lastClickedId.value = id;
    const next =
      selectedOrderId.value === id && !e?.shiftKey && !e?.ctrlKey && !e?.metaKey ? null : id;
    selectedOrderId.value = next;
    userPinnedId.value = next;
    broadcast(orderSelection(displayOrders, next));
  }

  function toggleSelectAll() {
    if (selectedIds.value.size === displayOrders.length) {
      selectedIds.value = new Set();
    } else {
      selectedIds.value = new Set(displayOrders.map((o) => o.id));
    }
  }

  function openOrderCtxMenu(e: React.MouseEvent, orderId: string) {
    e.preventDefault();
    e.stopPropagation();
    const order = displayOrders.find((o) => o.id === orderId);
    if (!order) return;

    if (!selectedIds.value.has(orderId)) {
      selectedIds.value = new Set([orderId]);
      lastClickedId.value = orderId;
    }

    const targetIds = selectedIds.value.size > 1 ? [...selectedIds.value] : [orderId];
    const targetOrders = displayOrders.filter((o) => targetIds.includes(o.id));
    const hasActive = targetOrders.some((o) => o.status === "pending" || o.status === "working");
    const hasHeld = targetOrders.some((o) => o.status === "held");
    const allBelongToUser = targetOrders.every((o) => o.userId === userId);
    const canManage =
      userRole === "admin" ||
      userRole === "risk-manager" ||
      userRole === "desk-head" ||
      (userRole === "trader" && allBelongToUser);
    const canKill = userRole === "admin" || userRole === "risk-manager";
    const multi = targetIds.length > 1;
    const label = multi ? `${targetIds.length} orders` : order.id.slice(0, 8);

    const items: ContextMenuEntry[] = [
      {
        label: "Select & broadcast",
        icon: "↗",
        onClick: () => selectOrder(order.id),
      },
      {
        label: "View asset in ladder",
        icon: "↗",
        onClick: () => broadcast({ selectedAsset: order.asset }),
      },
      {
        label: "Create similar order...",
        icon: "⧉",
        disabled: multi || userRole !== "trader",
        title:
          userRole !== "trader"
            ? "Insufficient permissions"
            : "Open a prefilled ticket based on this order",
        onClick: () => openOrderTicketWindow(orderTicketWindowSize, orderToTicketPrefill(order)),
      },
      { separator: true },
      {
        label: "Copy order ID",
        icon: "⎘",
        disabled: multi,
        onClick: () => navigator.clipboard.writeText(order.id),
      },
      { separator: true },
      {
        label: `Hold ${label}`,
        icon: "⏸",
        disabled: !hasActive || !canManage,
        title: !canManage
          ? "Insufficient permissions"
          : !hasActive
            ? "No active orders"
            : `Pause ${label}`,
        onClick: () => {
          for (const id of targetIds) dispatch(orderPatched({ id, patch: { status: "held" } }));
          dispatch(holdOrdersThunk(targetIds) as never);
        },
      },
      {
        label: `Unhold ${label}`,
        icon: "▶",
        disabled: !hasHeld || !canManage,
        title: !canManage
          ? "Insufficient permissions"
          : !hasHeld
            ? "No held orders"
            : `Resume ${label}`,
        onClick: () => {
          for (const id of targetIds) dispatch(orderPatched({ id, patch: { status: "working" } }));
          dispatch(unholdOrdersThunk(targetIds) as never);
        },
      },
      {
        label: `Cancel ${label}`,
        icon: "✕",
        danger: true,
        disabled: !(hasActive || hasHeld) || !canManage,
        title: !canManage ? "Insufficient permissions" : "Cancel selected orders",
        onClick: () => {
          for (const id of targetIds)
            dispatch(orderPatched({ id, patch: { status: "cancelled" } }));
          dispatch(cancelOrdersThunk(targetIds) as never);
          selectedIds.value = new Set();
        },
      },
    ];

    if (canKill) {
      items.push({ separator: true });
      items.push({
        label: `Force kill ${label}`,
        icon: "⚡",
        danger: true,
        title: "Immediately terminate, admin/risk-manager only",
        onClick: () => {
          for (const id of targetIds)
            dispatch(orderPatched({ id, patch: { status: "cancelled" } }));
          dispatch(cancelOrdersThunk(targetIds) as never);
          selectedIds.value = new Set();
        },
      });
    }

    ctxMenu.value = { x: e.clientX, y: e.clientY, items };
  }

  function openHeaderCtxMenu(e: React.MouseEvent, field: string | null, label: string) {
    e.preventDefault();
    const items: ContextMenuEntry[] = [];
    if (field) {
      items.push(
        {
          label: "Sort A → Z",
          icon: "↑",
          onClick: () => {
            dispatch(setSort({ gridId: "orderBlotter", field, dir: "asc" }));
            dispatch(saveGridPrefs());
          },
        },
        {
          label: "Sort Z → A",
          icon: "↓",
          onClick: () => {
            dispatch(setSort({ gridId: "orderBlotter", field, dir: "desc" }));
            dispatch(saveGridPrefs());
          },
        }
      );
    }
    items.push(
      {
        label: "Reset sort",
        icon: "↕",
        onClick: () => {
          dispatch(setSort({ gridId: "orderBlotter", field: null, dir: null }));
          dispatch(saveGridPrefs());
        },
      },
      { separator: true },
      {
        label: `Filter by ${label}`,
        icon: "⊟",
        onClick: () => {
          filterField.value = field ?? BLOTTER_FIELDS[0].key;
        },
      }
    );
    ctxMenu.value = { x: e.clientX, y: e.clientY, items };
  }

  const SORTABLE_COLS = new Set([
    "submittedAt",
    "asset",
    "side",
    "quantity",
    "limitPrice",
    "strategy",
    "status",
    "userId",
  ]);

  return (
    <div className="flex flex-col h-full relative" data-testid="order-blotter-panel">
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
      <div
        className="px-3 py-1.5 border-b border-panel flex items-center gap-2 shrink-0"
        data-testid="blotter-filter-bar"
      >
        {selectedOrderId.value && channelColour && (
          <span
            className="text-[10px] rounded px-1.5 py-0.5 font-mono tabular-nums shrink-0"
            style={{ color: channelColour, background: `${channelColour}22` }}
            title="Broadcasting selected order to linked panels"
          >
            ↗ {selectedOrderId.value.slice(0, 8)}
          </span>
        )}
        <span className="text-[10px] text-muted ml-auto">
          {isLoading
            ? "…"
            : displayOrders.length !== total && !pivotPrefs.enabled
              ? `${displayOrders.length} / ${total}`
              : `${total} order${total !== 1 ? "s" : ""}`}
        </span>
        <button
          type="button"
          data-testid="toggle-summary"
          aria-pressed={showSummary}
          onClick={toggleSummary}
          title="Show totals and averages for all matching orders"
          className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
            showSummary
              ? "bg-sky-900/50 text-sky-400"
              : "text-muted hover:text-label hover:bg-panel"
          }`}
        >
          Summary <Glyph g="Σ" />
        </button>
        <button
          type="button"
          data-testid="toggle-pivot"
          aria-pressed={pivotPrefs.enabled}
          onClick={() => updatePivot({ ...pivotPrefs, enabled: !pivotPrefs.enabled })}
          title="Group orders into a pivot table"
          className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
            pivotPrefs.enabled
              ? "bg-sky-900/50 text-sky-400"
              : "text-muted hover:text-label hover:bg-panel"
          }`}
        >
          Pivot <Glyph g="⊞" />
        </button>
        <button
          type="button"
          onClick={() => {
            showCfEditor.value = !showCfEditor.value;
          }}
          title="Conditional formatting rules"
          className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
            showCfEditor.value
              ? "bg-sky-900/50 text-sky-400"
              : "text-muted hover:text-label hover:bg-panel"
          }`}
        >
          Format <Glyph g="⚙" />
        </button>
        <PopOutButton panelId="order-blotter" />
      </div>

      <FilterBar
        gridId="orderBlotter"
        fields={BLOTTER_FIELDS}
        openFieldSignal={filterField}
        trailing={
          <ColumnSettingsButton
            title="Order blotter columns"
            cols={orderedCols}
            getWidth={getWidth}
            onResize={onResize}
            onReorder={onReorder}
          />
        }
      />

      {pivotPrefs.enabled && <OrderPivotControls prefs={pivotPrefs} onChange={updatePivot} />}

      {selectedIds.value.size > 1 && (
        <div
          data-testid="multi-select-bar"
          className="flex items-center gap-3 px-3 py-1 bg-sky-950/40 border-b border-sky-800/40 text-[10px] text-sky-300 shrink-0"
        >
          <span className="font-medium">{selectedIds.value.size} orders selected</span>
          <button
            type="button"
            onClick={() => {
              selectedIds.value = new Set();
            }}
            className="text-sky-500 hover:text-sky-300"
          >
            Clear
          </button>
        </div>
      )}

      <div ref={containerRef} className="min-h-0 overflow-auto flex-1">
        {isLoading && displayOrders.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-muted text-xs">Loading…</div>
        ) : total === 0 ? (
          <div className="flex items-center justify-center h-24 text-muted text-xs">
            No orders submitted yet
          </div>
        ) : displayOrders.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-muted text-xs">
            No orders match the active filters
          </div>
        ) : pivotPrefs.enabled ? (
          pivot ? (
            <OrderPivotTable pivot={pivot} summary={summary} prefs={pivotPrefs} />
          ) : (
            <div className="flex items-center justify-center h-24 text-muted text-xs">Loading…</div>
          )
        ) : (
          <table className="w-full min-w-max text-xs" data-testid="orders-table">
            <thead>
              <tr className="text-muted border-b border-panel sticky top-0 bg-page">
                <th
                  className="w-8 px-1 py-2 text-center"
                  aria-label="Select rows"
                  title="Select rows"
                >
                  <input
                    type="checkbox"
                    data-testid="select-all-checkbox"
                    checked={
                      displayOrders.length > 0 && selectedIds.value.size === displayOrders.length
                    }
                    onChange={toggleSelectAll}
                    className="accent-emerald-500 cursor-pointer"
                    title="Select all"
                  />
                </th>
                {orderedCols.map((col) => {
                  const sp = getStickyProps(col.key);
                  return (
                    <ResizableHeader
                      key={col.key}
                      colKey={col.key}
                      width={getWidth(col.key)}
                      minWidth={col.minWidth}
                      gridId="orderBlotter"
                      sortable={SORTABLE_COLS.has(col.key)}
                      frozen={sp !== null}
                      isLastFrozen={sp?.isLastFrozen}
                      style={sp?.style}
                      onResize={onResize}
                      onColumnDragStart={(k) => {
                        dragKey.value = k;
                      }}
                      onColumnDrop={(target) => {
                        if (dragKey.value) onReorder(dragKey.value, target);
                        dragKey.value = null;
                      }}
                      onContextMenu={(e) => openHeaderCtxMenu(e, col.key, col.label)}
                      onToggleFreeze={onToggleFreeze}
                      align={col.align}
                      title={BLOTTER_HEADER_TOOLTIPS[col.key] ?? col.label}
                      className={`px-3 py-2 bg-page ${col.align === "right" ? "text-right" : "text-left"}`}
                    >
                      {col.label}
                    </ResizableHeader>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {displayOrders.map((order) => {
                const { rowClasses, cellClasses } = applyCfRules(order, cfRules);
                return (
                  <Fragment key={order.id}>
                    <tr
                      data-testid={`order-row-${order.id}`}
                      onClick={(e) => selectOrder(order.id, e)}
                      {...keyActivate(() => selectOrder(order.id))}
                      onDoubleClick={() => {
                        if (userRole === "trader") {
                          openOrderTicketWindow(orderTicketWindowSize, orderToTicketPrefill(order));
                        }
                      }}
                      onContextMenu={(e) => openOrderCtxMenu(e, order.id)}
                      aria-selected={
                        selectedIds.value.has(order.id) || selectedOrderId.value === order.id
                      }
                      title={`${order.side} ${order.quantity.toLocaleString()} ${order.asset} @ ${formatPrice(
                        order.asset,
                        order.limitPrice
                      )}, ${order.status}. Double-click to create a similar order; right-click for actions.`}
                      style={
                        selectedOrderId.value === order.id && channelColour
                          ? {
                              borderLeft: `3px solid ${channelColour}`,
                              background: `${channelColour}18`,
                            }
                          : { borderLeft: "3px solid transparent" }
                      }
                      className={`border-b border-panel/40 cursor-pointer transition-colors ${rowClasses} ${
                        selectedOrderId.value === order.id && !channelColour
                          ? "bg-sky-900/20 border-l-2 border-l-sky-500"
                          : selectedOrderId.value !== order.id
                            ? "hover:bg-panel/20"
                            : ""
                      }`}
                    >
                      <td className="w-8 px-1 py-1.5 text-center">
                        <input
                          type="checkbox"
                          data-testid={`select-order-${order.id}`}
                          aria-label={`Select order ${order.id}`}
                          checked={selectedIds.value.has(order.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            e.stopPropagation();
                            const next = new Set(selectedIds.value);
                            if (next.has(order.id)) next.delete(order.id);
                            else next.add(order.id);
                            selectedIds.value = next;
                          }}
                          onKeyDown={(e) => {
                            if (e.key === " ") e.stopPropagation();
                          }}
                          className="accent-emerald-500 cursor-pointer"
                        />
                      </td>
                      {orderedCols.map((col) => {
                        const cellCls = cellClasses[col.key] ?? "";
                        const sp = getStickyProps(col.key);
                        const stickyStyle = sp?.style;
                        const stickyClass = sp
                          ? `bg-page${sp.isLastFrozen ? " border-r-2 border-r-divider" : ""}`
                          : "";
                        switch (col.key) {
                          case "submittedAt":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted tabular-nums whitespace-nowrap ${cellCls} ${stickyClass}`}
                              >
                                {formatTime(order.submittedAt)}
                              </td>
                            );
                          case "id":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted font-mono ${cellCls} ${stickyClass}`}
                              >
                                <span className="flex items-center gap-1.5">
                                  {order.id.slice(0, 8)}
                                  {order.children.length > 0 && (
                                    <span className="text-[9px] text-muted bg-panel rounded px-1 tabular-nums">
                                      {order.children.length}
                                    </span>
                                  )}
                                </span>
                              </td>
                            );
                          case "asset":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 font-semibold text-secondary ${cellCls} ${stickyClass}`}
                              >
                                {order.asset}
                                <ExchangeBadge symbol={order.asset} />
                              </td>
                            );
                          case "side":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 font-semibold ${
                                  order.side === "BUY" ? "text-emerald-400" : "text-red-400"
                                } ${cellCls} ${stickyClass}`}
                              >
                                {order.side}
                              </td>
                            );
                          case "quantity":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-right tabular-nums text-secondary ${cellCls} ${stickyClass}`}
                              >
                                {order.quantity.toLocaleString()}
                              </td>
                            );
                          case "limitPrice":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-right tabular-nums text-default ${cellCls} ${stickyClass}`}
                              >
                                {order.children.length > 0
                                  ? avgFillPrice(order.children)
                                  : formatPrice(order.asset, order.limitPrice)}
                              </td>
                            );
                          case "filled": {
                            const pct = Math.round(fillPct(order) * 100);
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 ${cellCls} ${stickyClass}`}
                                title={`${order.filled.toLocaleString()} of ${order.quantity.toLocaleString()} filled`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <div
                                    role="progressbar"
                                    aria-valuenow={pct}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-label="Fill progress"
                                    className="h-1.5 flex-1 rounded bg-panel overflow-hidden"
                                  >
                                    <div
                                      className="h-full bg-emerald-500"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <span
                                    data-testid="order-fill-pct"
                                    className="w-8 text-right tabular-nums text-secondary"
                                  >
                                    {pct}%
                                  </span>
                                </div>
                              </td>
                            );
                          }
                          case "strategy":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-label ${cellCls} ${stickyClass}`}
                              >
                                {order.strategy}
                              </td>
                            );
                          case "status":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 ${cellCls} ${stickyClass}`}
                              >
                                <span
                                  data-testid="order-status-badge"
                                  className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${
                                    ORDER_STATUS_STYLES[order.status]
                                  }`}
                                  title={ORDER_STATUS_DESCRIPTIONS[order.status]}
                                >
                                  {order.status}
                                </span>
                              </td>
                            );
                          case "userId":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted font-mono text-[10px] ${cellCls} ${stickyClass}`}
                                title={order.userId}
                              >
                                {order.userId ?? "n/a"}
                              </td>
                            );
                          case "counterparty":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted ${stickyClass}`}
                              >
                                n/a
                              </td>
                            );
                          case "liquidityFlag":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted ${stickyClass}`}
                              >
                                n/a
                              </td>
                            );
                          case "commission":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-right tabular-nums text-muted ${cellCls} ${stickyClass}`}
                              >
                                {totalCommission(order.children)}
                              </td>
                            );
                          case "settlementDate":
                            return (
                              <td
                                key={col.key}
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted font-mono text-[9px] ${stickyClass}`}
                              >
                                {order.settlementDate ?? "n/a"}
                              </td>
                            );
                          default:
                            return (
                              <td
                                key={col.key}
                                aria-hidden="true"
                                style={stickyStyle}
                                className={`px-3 py-1.5 text-muted ${stickyClass}`}
                              />
                            );
                        }
                      })}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {showSummary && <OrderSummaryBar summary={summary} />}

      {showCfEditor.value && (
        <CfRuleEditor
          gridId="orderBlotter"
          fields={BLOTTER_COLS}
          onClose={() => {
            showCfEditor.value = false;
          }}
        />
      )}
    </div>
  );
}
