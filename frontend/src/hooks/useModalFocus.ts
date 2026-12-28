import { type RefObject, useEffect } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableWithin(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
}

/** Where Tab should wrap to when focus is on the first or last element, else null. */
export function wrapTarget(
  items: HTMLElement[],
  active: Element | null,
  backwards: boolean
): HTMLElement | null {
  const edge = backwards ? items[0] : items[items.length - 1];
  if (!edge || active !== edge) return null;
  return backwards ? items[items.length - 1] : items[0];
}

function trapTab(root: HTMLElement, e: KeyboardEvent): void {
  if (e.key !== "Tab") return;
  const target = wrapTarget(focusableWithin(root), document.activeElement, e.shiftKey);
  if (!target) return;
  e.preventDefault();
  target.focus();
}

/**
 * Modal focus handling (WCAG 2.4.3): on mount, focus the first control in
 * the dialog (or the dialog itself; give it tabIndex -1), keep Tab inside
 * it, and on unmount (or when active turns false) return focus to whatever
 * had it before.
 */
export function useModalFocus(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const previous = document.activeElement as HTMLElement | null;
    (focusableWithin(root)[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => trapTab(root, e);
    root.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [ref, active]);
}
