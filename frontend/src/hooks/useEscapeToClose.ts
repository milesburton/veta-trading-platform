import type { Signal } from "@preact/signals-react";
import { useEffect } from "react";

/** Closes a popover when Escape is pressed while it is open. */
export function useEscapeToClose(open: Signal<boolean>): void {
  const isOpen = open.value;
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") open.value = false;
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, open]);
}
