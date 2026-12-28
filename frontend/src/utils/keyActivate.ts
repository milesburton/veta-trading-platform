import type { KeyboardEvent } from "react";

/** True for the keys that activate a button: Enter and Space. */
export function isActivationKey(key: string): boolean {
  return key === "Enter" || key === " ";
}

/**
 * Props that make a mouse-only element (a clickable row, tile or header)
 * reachable with Tab and activatable with Enter or Space (WCAG 2.1.1).
 * Spread next to the element's existing onClick.
 */
export function keyActivate(action: () => void) {
  return {
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || !isActivationKey(e.key)) return;
      e.preventDefault();
      action();
    },
  };
}
