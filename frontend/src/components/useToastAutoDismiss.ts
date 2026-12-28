import { useSignal } from "@preact/signals-react";
import { type Alert, alertAcknowledged } from "@veta/frontend/store/alertsSlice.ts";
import { useAppDispatch } from "@veta/frontend/store/hooks.ts";
import type React from "react";
import { useEffect } from "react";

/** How long a non-critical toast stays up once nobody is pointing at or inside it. */
const AUTO_DISMISS_MS = 8_000;

/**
 * Dismisses a non-critical toast after AUTO_DISMISS_MS, but holds the timer
 * while the pointer or keyboard focus is on it, so nobody loses the text
 * mid-read (WCAG 2.2.1). Spread the returned props on the toast.
 */
export function useToastAutoDismiss(alert: Alert | undefined) {
  const dispatch = useAppDispatch();
  const id = alert?.id;
  const severity = alert?.severity;
  const held = useSignal(false);
  const isHeld = held.value;
  useEffect(() => {
    if (!id || severity === "CRITICAL" || isHeld) return;
    const t = setTimeout(() => dispatch(alertAcknowledged(id)), AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [id, severity, isHeld, dispatch]);

  const hold = () => {
    held.value = true;
  };
  const release = () => {
    held.value = false;
  };
  return {
    onPointerEnter: hold,
    onPointerLeave: release,
    onFocus: hold,
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) release();
    },
  };
}
