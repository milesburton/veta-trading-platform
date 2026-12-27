import type { Signal } from "@preact/signals-react";
import { useSignal } from "@preact/signals-react";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useEffect, useRef } from "react";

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
  const acceptsRef = useRef(accepts);
  acceptsRef.current = accepts;
  const symbol = useSignal(linked && accepts(linked) ? linked : fallback);

  useEffect(() => {
    if (linked && acceptsRef.current(linked)) symbol.value = linked;
  }, [linked, symbol]);

  return symbol;
}
