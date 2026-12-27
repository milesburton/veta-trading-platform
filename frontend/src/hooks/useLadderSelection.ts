import { type Signal, useSignal } from "@preact/signals-react";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useChannelOut } from "@veta/frontend/hooks/useChannelOut.ts";
import type { AssetDef, MarketPrices } from "@veta/frontend/types.ts";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { ListImperativeAPI } from "react-window";

interface LadderSelectionArgs {
  assets: AssetDef[];
  filtered: AssetDef[];
  prices: MarketPrices;
  search: Signal<string>;
  sectorFilter: Signal<string>;
  listRef: RefObject<ListImperativeAPI | null>;
  /** Symbols per list row: 1 in the table, the column count in tiles. */
  perRow: number;
}

/**
 * The ladder's selected symbol: follows the incoming channel (clearing filters that hide
 * it and scrolling to it), broadcasts the user's picks, and selects the first priced
 * symbol when nothing is selected.
 */
export function useLadderSelection({
  assets,
  filtered,
  prices,
  search,
  sectorFilter,
  listRef,
  perRow,
}: LadderSelectionArgs): { selected: Signal<string | null>; select: (s: string | null) => void } {
  const broadcast = useChannelOut();
  const incomingAsset = useChannelIn().selectedAsset;
  const selected = useSignal<string | null>(null);
  const scrollPending = useRef(false);
  // Read, not a dependency: a filter change must not re-apply an old incoming symbol.
  const filteredNow = useRef(filtered);
  filteredNow.current = filtered;

  useEffect(() => {
    if (!incomingAsset || incomingAsset === selected.value) return;
    if (!assets.some((a) => a.symbol === incomingAsset)) return;
    if (!filteredNow.current.some((a) => a.symbol === incomingAsset)) {
      search.value = "";
      sectorFilter.value = "All";
    }
    selected.value = incomingAsset;
    scrollPending.current = true;
  }, [incomingAsset, assets, selected, search, sectorFilter]);

  useEffect(() => {
    if (!scrollPending.current) return;
    const index = filtered.findIndex((a) => a.symbol === selected.value);
    if (index < 0) return;
    scrollPending.current = false;
    listRef.current?.scrollToRow({ index: Math.floor(index / perRow), align: "smart" });
  }, [filtered, listRef, selected.value, perRow]);

  const select = useCallback(
    (symbol: string | null) => {
      selected.value = symbol;
      broadcast({ selectedAsset: symbol });
    },
    [selected, broadcast]
  );

  useEffect(() => {
    if (selected.value !== null) return;
    const first = assets[0];
    if (first && prices[first.symbol]) select(first.symbol);
  }, [assets, prices, selected, select]);

  return { selected, select };
}
