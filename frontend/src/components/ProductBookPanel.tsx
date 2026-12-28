import { useSignal } from "@preact/signals-react";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  type Product,
  type ProductState,
  useListProductsQuery,
  useSellProductMutation,
  useUnwindProductMutation,
} from "@veta/frontend/store/productsApi.ts";
import { useSubmitRfqMutation } from "@veta/frontend/store/rfqApi.ts";
import { keyActivate } from "@veta/frontend/utils/keyActivate.ts";
import { Fragment } from "react";

const STATE_COLOURS: Record<ProductState, string> = {
  draft: "bg-zinc-800 text-zinc-300 border-zinc-600",
  structured: "bg-blue-900/60 text-blue-300 border-blue-700",
  issued: "bg-emerald-900/60 text-emerald-300 border-emerald-700",
  sold: "bg-amber-900/60 text-amber-300 border-amber-700",
  unwound: "bg-panel text-label border-subtle",
};

const STATE_FILTERS: Array<ProductState | "all"> = [
  "all",
  "draft",
  "structured",
  "issued",
  "sold",
  "unwound",
];

function formatNotional(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${n.toLocaleString()}`;
}

export function ProductBookPanel() {
  const user = useAppSelector((s) => s.auth.user);
  const role = user?.role ?? "";

  const stateFilter = useSignal<ProductState | "all">("all");
  const expandedId = useSignal<string | null>(null);
  const feedback = useSignal<{ productId: string; ok: boolean; msg: string } | null>(null);

  const queryArg = stateFilter.value !== "all" ? { state: stateFilter.value } : undefined;
  const {
    data: products = [],
    isFetching: loading,
    error: queryError,
  } = useListProductsQuery(queryArg);

  const [submitRfq] = useSubmitRfqMutation();
  const [sellProduct] = useSellProductMutation();
  const [unwindProduct] = useUnwindProductMutation();

  const error = queryError
    ? "data" in queryError && (queryError.data as { error?: string }).error
      ? (queryError.data as { error: string }).error
      : "status" in queryError
        ? `HTTP ${queryError.status}`
        : "Unknown error"
    : null;

  function showFeedback(productId: string, ok: boolean, msg: string) {
    feedback.value = { productId, ok, msg };
    setTimeout(() => {
      feedback.value = null;
    }, 5_000);
  }

  async function handleRequestQuote(product: Product) {
    try {
      const data = await submitRfq({
        clientUserId: user?.id ?? "",
        asset: product.name,
        side: "BUY",
        quantity: 1,
        limitPrice: product.targetNotional,
      }).unwrap();
      showFeedback(product.productId, true, `Quote requested (RFQ: ${data.rfqId ?? "submitted"})`);
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      showFeedback(
        product.productId,
        false,
        e.data?.error ?? e.message ?? "Failed to request quote."
      );
    }
  }

  async function handleSell(product: Product) {
    try {
      await sellProduct({ productId: product.productId, soldTo: "eve", rfqId: "" }).unwrap();
      showFeedback(product.productId, true, "Product marked as sold.");
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      showFeedback(
        product.productId,
        false,
        e.data?.error ?? e.message ?? "Failed to mark as sold."
      );
    }
  }

  async function handleUnwind(product: Product) {
    try {
      await unwindProduct({ productId: product.productId }).unwrap();
      showFeedback(product.productId, true, "Product unwound.");
    } catch (err) {
      const e = err as { data?: { error?: string }; message?: string };
      showFeedback(product.productId, false, e.data?.error ?? e.message ?? "Failed to unwind.");
    }
  }

  function toggleExpand(productId: string) {
    expandedId.value = expandedId.value === productId ? null : productId;
  }

  return (
    <div className="flex flex-col h-full overflow-hidden" data-testid="product-book-panel">
      {/* Header */}
      <div className="px-3 py-2 border-b border-panel flex items-center justify-between flex-shrink-0 gap-2">
        <span className="text-xs font-semibold text-default uppercase tracking-wider">
          Product Book
        </span>
        <span className="text-[10px] text-muted">
          {loading ? "Loading…" : `${products.length} product${products.length !== 1 ? "s" : ""}`}
        </span>
      </div>

      {/* State filter tabs */}
      <div className="flex gap-0.5 px-3 pt-2 pb-1 border-b border-panel/60 flex-shrink-0 flex-wrap">
        {STATE_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => {
              stateFilter.value = f;
            }}
            className={`px-2 py-0.5 rounded text-[10px] font-medium capitalize transition-colors ${
              stateFilter.value === f
                ? "bg-divider text-secondary"
                : "text-muted hover:text-default hover:bg-panel/50"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {/* Error state */}
      {error && (
        <div className="mx-3 mt-2 rounded border border-red-700/40 bg-red-950/30 px-2.5 py-1.5 text-[10px] text-red-400">
          {error}
        </div>
      )}

      {/* Products table */}
      <div className="flex-1 min-h-0 overflow-auto">
        {products.length === 0 && !loading && (
          <div className="flex items-center justify-center py-10 text-subtle text-xs">
            No products found
          </div>
        )}

        {products.length > 0 && (
          <table className="w-full text-[10px] border-collapse">
            <thead>
              <tr className="bg-panel/60 text-muted text-left sticky top-0">
                <th className="px-2 py-1.5 font-normal" title="Unique product identifier">
                  ID
                </th>
                <th className="px-2 py-1.5 font-normal" title="Product name">
                  Name
                </th>
                <th className="px-2 py-1.5 font-normal" title="Lifecycle state of the product">
                  State
                </th>
                <th className="px-2 py-1.5 font-normal text-right" title="Target notional value">
                  Notional
                </th>
                <th
                  className="px-2 py-1.5 font-normal text-center"
                  title="Number of constituent legs"
                >
                  Legs
                </th>
                <th className="px-2 py-1.5 font-normal" title="User who created this product">
                  Created by
                </th>
                <th className="px-2 py-1.5 font-normal" title="Date the product was issued">
                  Issued
                </th>
                <th className="px-2 py-1.5 font-normal" title="Available actions for this product">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const isExpanded = expandedId.value === product.productId;
                const fb = feedback.value?.productId === product.productId ? feedback.value : null;
                return (
                  <Fragment key={product.productId}>
                    <tr
                      className="border-t border-divider/40 hover:bg-panel/20 cursor-pointer"
                      onClick={() => toggleExpand(product.productId)}
                      {...keyActivate(() => toggleExpand(product.productId))}
                    >
                      <td className="px-2 py-1.5 font-mono text-label text-[9px]">
                        {product.productId}
                      </td>
                      <td
                        className="px-2 py-1.5 text-secondary max-w-[120px] truncate"
                        title={product.name}
                      >
                        {product.name}
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`px-1 py-0.5 rounded border text-[9px] font-semibold uppercase ${
                            STATE_COLOURS[product.state]
                          }`}
                        >
                          {product.state}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-default">
                        {formatNotional(product.targetNotional)}
                      </td>
                      <td className="px-2 py-1.5 text-center text-label">{product.legs.length}</td>
                      <td className="px-2 py-1.5 text-muted font-mono text-[9px]">
                        {product.createdBy}
                      </td>
                      <td className="px-2 py-1.5 text-muted tabular-nums">
                        {product.issuedAt ? (
                          new Date(product.issuedAt).toLocaleDateString()
                        ) : (
                          <span className="text-divider">n/a</span>
                        )}
                      </td>
                      <td
                        className="px-2 py-1.5"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1">
                          {product.state === "issued" && role === "external-client" && (
                            <button
                              type="button"
                              onClick={() => void handleRequestQuote(product)}
                              className="px-1.5 py-0.5 rounded text-[9px] bg-sky-800 hover:bg-sky-700 text-sky-200 transition-colors"
                            >
                              Request Quote
                            </button>
                          )}
                          {product.state === "issued" && (role === "sales" || role === "admin") && (
                            <button
                              type="button"
                              onClick={() => void handleSell(product)}
                              className="px-1.5 py-0.5 rounded text-[9px] bg-amber-800 hover:bg-amber-700 text-amber-200 transition-colors"
                            >
                              Sell
                            </button>
                          )}
                          {product.state === "sold" && (role === "sales" || role === "admin") && (
                            <button
                              type="button"
                              onClick={() => void handleUnwind(product)}
                              className="px-1.5 py-0.5 rounded text-[9px] bg-divider hover:bg-subtle text-default transition-colors"
                            >
                              Unwind
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Feedback row */}
                    {fb && (
                      <tr key={`${product.productId}-fb`} className="border-t border-divider/20">
                        <td
                          colSpan={8}
                          className={`px-3 py-1 text-[10px] ${
                            fb.ok ? "text-emerald-400" : "text-red-400"
                          }`}
                        >
                          {fb.msg}
                        </td>
                      </tr>
                    )}

                    {/* Expanded legs row */}
                    {isExpanded && product.legs.length > 0 && (
                      <tr
                        key={`${product.productId}-legs`}
                        className="border-t border-divider/20 bg-surface/40"
                      >
                        <td colSpan={8} className="px-4 py-2">
                          <div className="text-[9px] text-muted uppercase tracking-wider mb-1.5 font-semibold">
                            Legs
                          </div>
                          <table className="w-full border-collapse">
                            <thead>
                              <tr className="text-subtle text-left">
                                <th
                                  className="pr-3 pb-0.5 font-normal"
                                  title="Unique leg identifier"
                                >
                                  Leg ID
                                </th>
                                <th className="pr-3 pb-0.5 font-normal" title="Leg instrument type">
                                  Type
                                </th>
                                <th
                                  className="pr-3 pb-0.5 font-normal"
                                  title="Instrument symbol for this leg"
                                >
                                  Symbol
                                </th>
                                <th
                                  className="pr-3 pb-0.5 font-normal text-right"
                                  title="Portfolio weight percentage for this leg"
                                >
                                  Weight
                                </th>
                                <th
                                  className="pr-3 pb-0.5 font-normal text-right"
                                  title="Computed quantity for this leg"
                                >
                                  Qty
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {product.legs.map((leg) => (
                                <tr key={leg.legId} className="text-label">
                                  <td className="pr-3 py-0.5 font-mono text-[9px]">{leg.legId}</td>
                                  <td className="pr-3 py-0.5">
                                    <span
                                      className={`px-1 py-0.5 rounded text-[8px] font-semibold ${
                                        leg.type === "equity"
                                          ? "bg-sky-900/60 text-sky-300"
                                          : leg.type === "bond"
                                            ? "bg-amber-900/60 text-amber-300"
                                            : "bg-purple-900/60 text-purple-300"
                                      }`}
                                    >
                                      {leg.type.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="pr-3 py-0.5 font-mono text-default">
                                    {leg.symbol}
                                  </td>
                                  <td className="pr-3 py-0.5 text-right tabular-nums">
                                    {(leg.weight * 100).toFixed(1)}%
                                  </td>
                                  <td className="pr-3 py-0.5 text-right tabular-nums">
                                    {leg.quantity != null ? (
                                      leg.quantity.toLocaleString()
                                    ) : (
                                      <span className="text-divider">n/a</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}

                    {isExpanded && product.legs.length === 0 && (
                      <tr
                        key={`${product.productId}-no-legs`}
                        className="border-t border-divider/20 bg-surface/40"
                      >
                        <td colSpan={8} className="px-4 py-2 text-[10px] text-subtle">
                          No legs defined.
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
