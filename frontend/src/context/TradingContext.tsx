/**
 * TradingContext, thin wrapper for DOM-imperative operations only.
 * Strategy, side, and showShortcuts state have moved to uiSlice (Redux).
 * This context manages only the ticketRef (DOM element ref) which is
 * not serializable and must NOT go into Redux state.
 */

import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { hideShortcuts, selectOrderTicketWindowSize } from "@veta/frontend/store/uiSlice.ts";
import { openOrderTicketWindow } from "@veta/frontend/utils/orderTicketWindow.ts";
import { createContext, useCallback, useContext, useRef } from "react";
import { ShortcutOverlay } from "./ShortcutOverlay.tsx";
import { useTradingHotkeys } from "./useTradingHotkeys.ts";

interface TradingContextValue {
  focusTicket: () => void;
  registerTicketRef: (ref: HTMLElement | null) => void;
  openOrderTicket: () => void;
}

const TradingContext = createContext<TradingContextValue | null>(null);

export function TradingProvider({ children }: { children: React.ReactNode }) {
  const ticketRef = useRef<HTMLElement | null>(null);
  const dispatch = useAppDispatch();
  const showShortcuts = useAppSelector((s) => s.ui.showShortcuts);
  const orderTicketWindowSize = useAppSelector(selectOrderTicketWindowSize);

  const focusTicket = useCallback(() => {
    ticketRef.current?.focus();
  }, []);

  const registerTicketRef = useCallback((ref: HTMLElement | null) => {
    ticketRef.current = ref;
  }, []);

  const openTicket = useCallback(() => {
    openOrderTicketWindow(orderTicketWindowSize);
  }, [orderTicketWindowSize]);

  useTradingHotkeys(openTicket);

  return (
    <TradingContext.Provider
      value={{ focusTicket, registerTicketRef, openOrderTicket: openTicket }}
    >
      {children}
      {showShortcuts && <ShortcutOverlay onClose={() => dispatch(hideShortcuts())} />}
    </TradingContext.Provider>
  );
}

export function useTradingContext() {
  const ctx = useContext(TradingContext);
  if (!ctx) {
    throw new Error("useTradingContext must be used inside TradingProvider");
  }
  return ctx;
}
