import type { UnknownAction } from "@reduxjs/toolkit";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  hideShortcuts,
  saveUiPrefs,
  setActiveSide,
  setActiveStrategy,
  toggleShortcuts,
} from "@veta/frontend/store/uiSlice.ts";
import type { OrderSide, Strategy } from "@veta/frontend/types.ts";
import { useHotkeys } from "react-hotkeys-hook";

const STRATEGIES: Strategy[] = ["LIMIT", "TWAP", "POV", "VWAP"];

function nextStrategy(current: Strategy): Strategy {
  return STRATEGIES[(STRATEGIES.indexOf(current) + 1) % STRATEGIES.length];
}

/**
 * Global trading shortcuts. Tab is never bound: it must move focus
 * (WCAG 2.1.1, 2.1.2), so strategy cycling is Alt+T. Single-character
 * shortcuts honour the user's singleKeyShortcuts preference (WCAG 2.1.4);
 * Ctrl+/ always opens the shortcut list, where that preference is set.
 */
export function useTradingHotkeys(openTicket: () => void): void {
  const dispatch = useAppDispatch();
  const activeStrategy = useAppSelector((s) => s.ui.activeStrategy);
  const singleKey = {
    preventDefault: true,
    enabled: useAppSelector((s) => s.ui.singleKeyShortcuts),
  };
  const save = () => dispatch(saveUiPrefs() as unknown as UnknownAction);
  const setSide = (side: OrderSide) => {
    dispatch(setActiveSide(side));
    save();
  };

  useHotkeys("f,n", openTicket, singleKey);
  useHotkeys("b", () => setSide("BUY"), singleKey);
  useHotkeys("s", () => setSide("SELL"), singleKey);
  useHotkeys("shift+slash", () => dispatch(toggleShortcuts()), singleKey);
  useHotkeys(
    "alt+t",
    () => {
      dispatch(setActiveStrategy(nextStrategy(activeStrategy)));
      save();
    },
    { preventDefault: true }
  );
  useHotkeys("ctrl+slash", () => dispatch(toggleShortcuts()), { preventDefault: true });
  useHotkeys("escape", () => dispatch(hideShortcuts()), { preventDefault: false });
}
