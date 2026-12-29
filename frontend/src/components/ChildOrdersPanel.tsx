import { useSignal } from "@preact/signals-react";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useChannelOut } from "@veta/frontend/hooks/useChannelOut.ts";
import { useColumnLayout } from "@veta/frontend/hooks/useColumnLayout.ts";
import { useQueryGridQuery } from "@veta/frontend/store/gridApi.ts";
import type { ChildOrder, LiquidityFlag, OrderRecord } from "@veta/frontend/types.ts";
import { ORDER_STATUS_DESCRIPTIONS } from "@veta/frontend/types.ts";
import type { ColDef } from "@veta/frontend/types/gridPrefs.ts";
import { childDisplayStatus, restingQty } from "@veta/frontend/utils/childStatus.ts";
import { formatTime } from "@veta/frontend/utils/format.ts";
import { keyActivate } from "@veta/frontend/utils/keyActivate.ts";
import { orderSelection } from "@veta/frontend/utils/orderSelection.ts";
import { ORDER_STATUS_STYLES } from "@veta/frontend/utils/orderStatusStyles.ts";
import { CHANNEL_COLOURS } from "./dashboard/panelRegistry.ts";
import { ColumnSettingsButton } from "./grid/ColumnSettingsButton.tsx";
import { ResizableHeader } from "./grid/ResizableHeader.tsx";

const CHILD_COL_TOOLTIPS: Partial<Record<string, string>> = {
  time: "Time the execution slice was submitted",
  sliceId: "Unique identifier for this execution slice",
  qty: "Slice quantity sent to the venue",
  fillPx: "Average fill price for this slice",
  filled: "Quantity filled on this slice",
  venue: "Execution venue",
  status: "Slice lifecycle status",
  cpty: "Counterparty for this fill",
  liq: "Liquidity flag: MAKER, TAKER, or CROSS",
  comm: "Commission charged for this slice",
  settle: "Settlement date",
};

const RESTING_STYLE =
  "bg-semantic-status-info/6 text-semantic-status-info border border-dashed border-semantic-status-info/50";

/** A slice's status; a resting slice (ADR 0018) says what it waits for and until when. */
function ChildStatusBadge({ child }: { child: ChildOrder }) {
  const now = Date.now();
  const status = childDisplayStatus(child, now);
  const resting = status === "resting";
  const title = resting
    ? `Resting on the venue: ${restingQty(child, now)} left at ${child.limitPrice}, until ${formatTime(child.restsUntil ?? now)}`
    : ORDER_STATUS_DESCRIPTIONS[child.status];
  return (
    <span
      className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
        resting ? RESTING_STYLE : ORDER_STATUS_STYLES[child.status]
      }`}
      title={title}
      data-testid={`child-status-${child.id}`}
    >
      {status}
    </span>
  );
}

const CHILD_COLS: ColDef[] = [
  { key: "time", label: "Time", type: "string", defaultWidth: 80 },
  { key: "sliceId", label: "Slice ID", type: "string", defaultWidth: 96 },
  {
    key: "qty",
    label: "Qty",
    type: "number",
    defaultWidth: 64,
    align: "right",
  },
  {
    key: "fillPx",
    label: "Fill Px",
    type: "number",
    defaultWidth: 72,
    align: "right",
  },
  {
    key: "filled",
    label: "Filled",
    type: "number",
    defaultWidth: 64,
    align: "right",
  },
  { key: "venue", label: "Venue", type: "string", defaultWidth: 64 },
  { key: "status", label: "Status", type: "string", defaultWidth: 72 },
  { key: "cpty", label: "Cpty", type: "string", defaultWidth: 72 },
  { key: "liq", label: "Liq", type: "string", defaultWidth: 44 },
  {
    key: "comm",
    label: "Comm",
    type: "number",
    defaultWidth: 64,
    align: "right",
  },
  { key: "settle", label: "Settle", type: "string", defaultWidth: 64 },
];

const LIQ_STYLES: Record<LiquidityFlag, string> = {
  MAKER: "text-semantic-maker",
  TAKER: "text-semantic-taker",
  CROSS: "text-semantic-cross",
};

export function ChildOrdersPanel() {
  const channelIn = useChannelIn();
  const broadcast = useChannelOut();
  const { incoming, outgoing } = useChannelContext();

  const inColour = incoming !== null ? (CHANNEL_COLOURS[incoming]?.hex ?? null) : null;
  const outColour = outgoing !== null ? (CHANNEL_COLOURS[outgoing]?.hex ?? null) : null;

  const parentOrderId = channelIn.selectedOrderId;
  const selectedChildId = useSignal<string | null>(null);
  const dragKey = useSignal<string | null>(null);

  const { data: gridData } = useQueryGridQuery(
    {
      gridId: "orderBlotter",
      filterExpr: {
        kind: "group",
        id: "root",
        join: "AND",
        rules: [
          {
            kind: "rule",
            id: "r0",
            field: "id",
            op: "=",
            value: parentOrderId ?? "",
          },
        ],
      },
      sortField: null,
      sortDir: null,
      offset: 0,
      limit: 1,
    },
    { skip: !parentOrderId, pollingInterval: 3_000 }
  );
  const parentOrder: OrderRecord | null = (gridData?.rows[0] as OrderRecord | undefined) ?? null;
  const children: ChildOrder[] = (parentOrder?.children as ChildOrder[] | undefined) ?? [];

  const { orderedCols, getWidth, onResize, onReorder } = useColumnLayout("childOrders", CHILD_COLS);

  function selectChild(id: string) {
    const next = selectedChildId.value === id ? null : id;
    selectedChildId.value = next;
    broadcast(orderSelection(children, next));
  }

  return (
    <div className="flex flex-col h-full bg-page overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-panel shrink-0 min-h-0">
        {inColour && (
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: inColour }}
            title="Receives selected order from linked panel"
          />
        )}
        <span className="text-[11px] text-label font-medium truncate">
          {parentOrder
            ? `${parentOrder.asset} ${parentOrder.side} ${parentOrder.quantity}, ${children.length} slice${
                children.length !== 1 ? "s" : ""
              }`
            : "No order selected"}
        </span>
        <span className="ml-auto">
          <ColumnSettingsButton
            title="Child order columns"
            cols={orderedCols}
            getWidth={getWidth}
            onResize={onResize}
            onReorder={onReorder}
          />
        </span>
        {outColour && (
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: outColour }}
            title="Broadcasts selected child to linked panel"
          />
        )}
      </div>

      {/* No parent selected */}
      {!parentOrder && (
        <div className="flex-1 flex items-center justify-center text-subtle text-[11px]">
          {incoming !== null
            ? "Select an order in the linked blotter"
            : "Link an incoming channel from an Order Blotter"}
        </div>
      )}

      {/* Children table */}
      {parentOrder && children.length === 0 && (
        <div className="flex-1 flex items-center justify-center text-subtle text-[11px]">
          No execution slices yet
        </div>
      )}

      {parentOrder && children.length > 0 && (
        <div className="flex-1 overflow-auto min-h-0">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-divider text-muted text-[10px] font-medium">
                {orderedCols.map((col) => (
                  <ResizableHeader
                    key={col.key}
                    colKey={col.key}
                    width={getWidth(col.key)}
                    minWidth={col.minWidth}
                    gridId="childOrders"
                    onResize={onResize}
                    onColumnDragStart={(k) => {
                      dragKey.value = k;
                    }}
                    onColumnDrop={(target) => {
                      if (dragKey.value) onReorder(dragKey.value, target);
                      dragKey.value = null;
                    }}
                    align={col.align}
                    title={CHILD_COL_TOOLTIPS[col.key] ?? col.label}
                    className={`px-3 py-1.5 ${col.align === "right" ? "text-right" : "text-left"}`}
                  >
                    {col.label}
                  </ResizableHeader>
                ))}
              </tr>
            </thead>
            <tbody>
              {children.map((child) => {
                const isSelected = selectedChildId.value === child.id;
                return (
                  <tr
                    key={child.id}
                    onClick={() => selectChild(child.id)}
                    {...keyActivate(() => selectChild(child.id))}
                    className={`border-b border-panel/40 cursor-pointer transition-colors ${
                      isSelected ? "bg-sky-900/20 border-l-2 border-l-sky-500" : "hover:bg-panel/30"
                    }`}
                  >
                    <td className="px-3 py-1.5 tabular-nums whitespace-nowrap text-label">
                      {formatTime(child.submittedAt)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-muted">{child.id.slice(0, 12)}…</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-default">
                      {child.quantity}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-default">
                      {child.avgFillPrice !== undefined
                        ? child.avgFillPrice.toFixed(4)
                        : child.limitPrice.toFixed(4)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-label">
                      {child.filled > 0 ? child.filled : "n/a"}
                    </td>
                    <td className="px-3 py-1.5">
                      {child.venue ? (
                        <span className="text-[9px] font-mono text-muted bg-panel rounded px-1">
                          {child.venue}
                        </span>
                      ) : (
                        <span className="text-subtle">n/a</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      <ChildStatusBadge child={child} />
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[9px] text-muted">
                      {child.counterparty ?? "n/a"}
                    </td>
                    <td
                      className={`px-3 py-1.5 text-[9px] font-semibold ${
                        child.liquidityFlag ? LIQ_STYLES[child.liquidityFlag] : "text-subtle"
                      }`}
                    >
                      {child.liquidityFlag ?? "n/a"}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-[9px] text-muted">
                      {child.commissionUSD !== undefined
                        ? `$${child.commissionUSD.toFixed(2)}`
                        : "n/a"}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[9px] text-subtle">
                      {child.settlementDate ?? "n/a"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
