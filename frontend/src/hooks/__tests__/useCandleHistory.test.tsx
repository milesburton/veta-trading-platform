import { configureStore, type Middleware } from "@reduxjs/toolkit";
import { renderHook } from "@testing-library/react";
import { useCandleHistory } from "@veta/frontend/hooks/useCandleHistory";
import { candlesRequested, candlesSeeded, marketSlice } from "@veta/frontend/store/marketSlice";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it } from "vite-plus/test";

function setup() {
  const seen: string[] = [];
  const spy: Middleware = () => (next) => (action) => {
    seen.push((action as { type: string }).type);
    return next(action);
  };
  const store = configureStore({
    reducer: { market: marketSlice.reducer },
    middleware: (gdm) => gdm().concat(spy),
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return { store, seen, wrapper };
}

describe("useCandleHistory", () => {
  it("asks for candles the first time a symbol is shown", () => {
    const { seen, wrapper } = setup();
    const { result } = renderHook(() => useCandleHistory("AAPL"), { wrapper });

    expect(result.current.ready).toBe(false);
    expect(seen.filter((t) => t === candlesRequested.type)).toHaveLength(1);
  });

  it("does not ask again once the symbol's candles are seeded", () => {
    const { store, seen, wrapper } = setup();
    store.dispatch(candlesSeeded({ symbol: "AAPL", candles: { "1m": [], "5m": [] } }));
    const { result } = renderHook(() => useCandleHistory("AAPL"), { wrapper });

    expect(result.current.ready).toBe(true);
    expect(seen).not.toContain(candlesRequested.type);
  });

  it("asks for nothing without a symbol", () => {
    const { seen, wrapper } = setup();
    renderHook(() => useCandleHistory(null), { wrapper });

    expect(seen).not.toContain(candlesRequested.type);
  });
});
