import { useSyncExternalStore } from "react";

/**
 * Below this width VETA switches to its narrow layout: one panel at a time,
 * a collapsed workspace list and a wrapping header (WCAG 1.4.10 Reflow).
 * 767 px covers 320 px phones and a 1280 px screen zoomed to 200%.
 */
export const NARROW_QUERY = "(max-width: 767px)";

function subscribe(onChange: () => void): () => void {
  const query = globalThis.matchMedia?.(NARROW_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

const isNarrow = (): boolean => globalThis.matchMedia?.(NARROW_QUERY).matches ?? false;

export function useNarrowViewport(): boolean {
  return useSyncExternalStore(subscribe, isNarrow, () => false);
}
