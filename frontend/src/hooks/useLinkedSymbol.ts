import type { Signal } from "@preact/signals-react";
import { useSignal } from "@preact/signals-react";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { selectEquitySymbols } from "@veta/frontend/store/selectors.ts";
import { useEffect } from "react";

const acceptAll = (): boolean => true;

/**
 * A panel's own instrument choice that also follows its linked channel. The panel keeps
 * its picker; a new linked selection replaces the choice only when `accepts` allows it
 * (an equity must not land in a bond-only panel).
 */
export function useLinkedSymbol(
  fallback: string,
  accepts: (symbol: string) => boolean = acceptAll
): Signal<string> {
  const linked = useChannelIn().selectedAsset;
  // Evaluated each render, so a symbol rejected before the panel's instrument list loaded
  // is taken once it becomes acceptable.
  const usable = linked !== null && accepts(linked) ? linked : null;
  const symbol = useSignal(usable ?? fallback);

  useEffect(() => {
    if (usable) symbol.value = usable;
  }, [usable, symbol]);

  return symbol;
}

/** useLinkedSymbol for equity-option panels: only equities are taken from the link. */
export function useLinkedEquity(fallback: string): Signal<string> {
  const equities = useAppSelector(selectEquitySymbols);
  return useLinkedSymbol(fallback, (s) => equities.has(s));
}
