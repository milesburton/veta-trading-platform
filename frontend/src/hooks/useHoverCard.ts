import { type Signal, useSignal } from "@preact/signals-react";
import { useEffect, useRef } from "react";

/** How long the card stays after the pointer leaves, so it can move onto the card. */
export const HOVER_CARD_GRACE_MS = 200;

export type HoverCard<T> = {
  card: Signal<T | null>;
  /** Show the card, unless Escape dismissed it and the pointer has not left since. */
  show: (data: T) => void;
  /** Hide after the grace period: the pointer is leaving the trigger. */
  hideSoon: () => void;
  /** Hide now, and allow the next hover to show it again. */
  hide: () => void;
  /** Spread on the card so the pointer can rest on it (WCAG 1.4.13 hoverable). */
  cardProps: { onMouseEnter: () => void; onMouseLeave: () => void };
};

/**
 * Extra content shown on hover or focus that meets WCAG 1.4.13: it can be
 * dismissed with Escape without moving the pointer, the pointer can move onto
 * it without it vanishing, and it stays until the user moves away.
 */
export function useHoverCard<T>(): HoverCard<T> {
  const card = useSignal<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissed = useRef(false);

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const hide = () => {
    cancel();
    dismissed.current = false;
    card.value = null;
  };
  const hideSoon = () => {
    cancel();
    timer.current = setTimeout(hide, HOVER_CARD_GRACE_MS);
  };
  const show = (data: T) => {
    cancel();
    if (!dismissed.current) card.value = data;
  };

  const open = card.value !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      cancel();
      dismissed.current = true;
      card.value = null;
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, card]);

  useEffect(() => cancel, []);

  return {
    card,
    show,
    hideSoon,
    hide,
    cardProps: { onMouseEnter: cancel, onMouseLeave: hideSoon },
  };
}
