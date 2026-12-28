import { useSignal } from "@preact/signals-react";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useListRfqsQuery,
  useMarkupRfqMutation,
  useRejectRfqMutation,
  useRouteRfqMutation,
} from "@veta/frontend/store/rfqApi.ts";
import { keyActivate } from "@veta/frontend/utils/keyActivate.ts";
import { SELL_SIDE_RFQ_STATE_COLORS } from "./rfq/shared.ts";

function ageLabel(createdAt: number): string {
  const secs = Math.floor((Date.now() - createdAt) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

export function SalesWorkbenchPanel() {
  const user = useAppSelector((s) => s.auth.user);

  const selectedRfqId = useSignal<string | null>(null);
  const markupBps = useSignal("25");
  const actionError = useSignal<string | null>(null);

  const { data: rfqs = [] } = useListRfqsQuery(undefined, { pollingInterval: 10_000 });

  const [routeRfq] = useRouteRfqMutation();
  const [markupRfq] = useMarkupRfqMutation();
  const [rejectRfq] = useRejectRfqMutation();

  async function handleRoute(rfqId: string) {
    if (!user) return;
    actionError.value = null;
    try {
      await routeRfq({ rfqId, salesUserId: user.id }).unwrap();
      selectedRfqId.value = rfqId;
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      actionError.value = e.data?.error ?? e.message ?? "Error";
    }
  }

  async function handleMarkup(rfqId: string) {
    if (!user) return;
    actionError.value = null;
    try {
      await markupRfq({ rfqId, salesUserId: user.id, markupBps: Number(markupBps.value) }).unwrap();
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      actionError.value = e.data?.error ?? e.message ?? "Error";
    }
  }

  async function handleReject(rfqId: string) {
    if (!user) return;
    actionError.value = null;
    try {
      await rejectRfq({ rfqId, rejectedBy: user.id }).unwrap();
      if (selectedRfqId.value === rfqId) selectedRfqId.value = null;
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      actionError.value = e.data?.error ?? e.message ?? "Error";
    }
  }

  // Find the RFQ currently selected for markup
  const selectedRfq = rfqs.find((r) => r.rfqId === selectedRfqId.value) ?? null;
  const markupCandidates = rfqs.filter(
    (r) => r.state === "SALES_MARKUP" && r.salesUserId === user?.id
  );
  const activeMarkupRfq =
    selectedRfq?.state === "SALES_MARKUP" && selectedRfq.salesUserId === user?.id
      ? selectedRfq
      : (markupCandidates[0] ?? null);

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="sales-workbench-panel">
      {/* Header */}
      <div className="px-3 py-2 border-b border-panel flex items-center gap-3 flex-shrink-0">
        <span className="text-xs font-semibold text-default uppercase tracking-wider">
          Sales Workbench
        </span>
        <span className="text-[10px] text-muted">
          {rfqs.length} RFQ{rfqs.length !== 1 ? "s" : ""}
        </span>
      </div>

      <div className="flex flex-col gap-3 min-h-0 overflow-auto flex-1 p-3">
        {actionError.value && (
          <div className="text-xs px-2 py-1.5 rounded bg-red-900 text-red-400">
            {actionError.value}
          </div>
        )}

        {/* Incoming RFQs table */}
        <div className="flex flex-col gap-1.5">
          <div className="text-[10px] text-muted uppercase tracking-wider font-semibold">
            Incoming RFQs
          </div>
          {rfqs.length === 0 ? (
            <div className="text-xs text-subtle py-2">No RFQs in the system.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-muted text-[10px] uppercase tracking-wider">
                    <th className="text-left py-1 pr-2" title="Unique request-for-quote identifier">
                      RFQ ID
                    </th>
                    <th className="text-left py-1 pr-2" title="Client who submitted the RFQ">
                      Client
                    </th>
                    <th className="text-left py-1 pr-2" title="Instrument being quoted">
                      Asset
                    </th>
                    <th className="text-left py-1 pr-2" title="Direction: BUY or SELL">
                      Side
                    </th>
                    <th className="text-right py-1 pr-2" title="Requested quantity">
                      Qty
                    </th>
                    <th className="text-left py-1 pr-2" title="Current RFQ lifecycle state">
                      State
                    </th>
                    <th
                      className="text-right py-1 pr-2"
                      title="Time elapsed since the RFQ was received"
                    >
                      Age
                    </th>
                    <th className="text-left py-1" title="Available action for this RFQ">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rfqs.map((rfq) => {
                    const isActionable = rfq.state === "CLIENT_REQUEST";
                    const isMarkupMine =
                      rfq.state === "SALES_MARKUP" && rfq.salesUserId === user?.id;
                    const isSelected = rfq.rfqId === selectedRfqId.value;
                    return (
                      <tr
                        key={rfq.rfqId}
                        onClick={() => {
                          selectedRfqId.value = isSelected ? null : rfq.rfqId;
                        }}
                        {...keyActivate(() => {
                          selectedRfqId.value = isSelected ? null : rfq.rfqId;
                        })}
                        className={`border-t border-panel cursor-pointer transition-colors ${
                          isActionable
                            ? "bg-blue-950 hover:bg-blue-900"
                            : isSelected
                              ? "bg-panel"
                              : "hover:bg-surface"
                        }`}
                      >
                        <td className="py-1.5 pr-2 text-label font-mono text-[10px]">
                          {rfq.rfqId}
                        </td>
                        <td
                          className="py-1.5 pr-2 text-label text-[10px] truncate max-w-[80px]"
                          title={rfq.clientUserId}
                        >
                          {rfq.clientUserId}
                        </td>
                        <td className="py-1.5 pr-2 text-secondary font-semibold">{rfq.asset}</td>
                        <td
                          className={`py-1.5 pr-2 font-semibold ${rfq.side === "BUY" ? "text-emerald-400" : "text-red-400"}`}
                        >
                          {rfq.side}
                        </td>
                        <td className="py-1.5 pr-2 text-right tabular-nums text-default">
                          {rfq.quantity.toLocaleString()}
                        </td>
                        <td className="py-1.5 pr-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${SELL_SIDE_RFQ_STATE_COLORS[rfq.state]}`}
                          >
                            {rfq.state.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2 text-right tabular-nums text-muted text-[10px]">
                          {ageLabel(rfq.createdAt)}
                        </td>
                        <td className="py-1.5">
                          <div className="flex gap-1">
                            {isActionable && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRoute(rfq.rfqId);
                                }}
                                className="px-2 py-0.5 text-[10px] rounded bg-blue-700 hover:bg-blue-600 text-white font-semibold transition-colors"
                              >
                                Route
                              </button>
                            )}
                            {isMarkupMine && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  selectedRfqId.value = rfq.rfqId;
                                }}
                                className="px-2 py-0.5 text-[10px] rounded bg-amber-700 hover:brightness-90 text-white font-semibold transition-colors"
                              >
                                Markup
                              </button>
                            )}
                            {rfq.state !== "CONFIRMED" && rfq.state !== "REJECTED" && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReject(rfq.rfqId);
                                }}
                                className="px-2 py-0.5 text-[10px] rounded bg-red-700 hover:brightness-90 text-white font-semibold transition-colors"
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Apply Markup section */}
        {activeMarkupRfq && (
          <div className="border border-amber-800 rounded p-3 flex flex-col gap-2.5 bg-amber-950/30">
            <div className="text-[10px] text-amber-400 uppercase tracking-wider font-semibold">
              Apply Markup, {activeMarkupRfq.rfqId}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-muted">Asset</span>
                <span className="ml-2 text-secondary font-semibold">{activeMarkupRfq.asset}</span>
              </div>
              <div>
                <span className="text-muted">Side</span>
                <span
                  className={`ml-2 font-semibold ${activeMarkupRfq.side === "BUY" ? "text-emerald-400" : "text-red-400"}`}
                >
                  {activeMarkupRfq.side}
                </span>
              </div>
              <div>
                <span className="text-muted">Qty</span>
                <span className="ml-2 text-default tabular-nums">
                  {activeMarkupRfq.quantity.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-muted">Dealer Price</span>
                <span className="ml-2 text-default tabular-nums">
                  {activeMarkupRfq.dealerBestPrice != null
                    ? `$${activeMarkupRfq.dealerBestPrice.toFixed(2)}`
                    : "n/a"}
                </span>
              </div>
            </div>
            <div>
              <label htmlFor="sw-markup-bps" className="block text-xs text-muted mb-1">
                Markup (bps)
              </label>
              <input
                id="sw-markup-bps"
                type="number"
                min="0"
                max="500"
                step="1"
                value={markupBps.value}
                onChange={(e) => {
                  markupBps.value = e.target.value;
                }}
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-amber-500 tabular-nums"
              />
              {activeMarkupRfq.dealerBestPrice != null && markupBps.value && (
                <div className="mt-1 text-[10px] text-muted">
                  Client price:{" "}
                  <span className="text-amber-300 tabular-nums font-semibold">
                    $
                    {(activeMarkupRfq.side === "BUY"
                      ? activeMarkupRfq.dealerBestPrice * (1 + Number(markupBps.value) / 10_000)
                      : activeMarkupRfq.dealerBestPrice * (1 - Number(markupBps.value) / 10_000)
                    ).toFixed(2)}
                  </span>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleMarkup(activeMarkupRfq.rfqId)}
                className="flex-1 py-1.5 text-xs font-semibold rounded bg-amber-700 hover:brightness-90 text-white transition-colors"
              >
                Send Quote to Client
              </button>
              <button
                type="button"
                onClick={() => handleReject(activeMarkupRfq.rfqId)}
                className="px-3 py-1.5 text-xs font-semibold rounded bg-red-700 hover:brightness-90 text-white transition-colors"
              >
                Reject
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
