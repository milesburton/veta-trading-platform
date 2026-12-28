import type { Signal } from "@preact/signals-react";
import { useEffect, useRef } from "react";

/** Calls onEscape when Escape is pressed while active is true. */
export function useEscapeKey(active: boolean, onEscape: () => void): void {
  const handler = useRef(onEscape);
  handler.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handler.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}

/** Closes a popover when Escape is pressed while it is open. */
export function useEscapeToClose(open: Signal<boolean>): void {
  useEscapeKey(open.value, () => {
    open.value = false;
  });
}
