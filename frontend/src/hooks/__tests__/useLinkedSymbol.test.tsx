import { configureStore } from "@reduxjs/toolkit";
import { act, renderHook } from "@testing-library/react";
import { ChannelContext } from "@veta/frontend/contexts/ChannelContext";
import { useLinkedSymbol } from "@veta/frontend/hooks/useLinkedSymbol";
import { channelsSlice, channelUpdated } from "@veta/frontend/store/channelsSlice";
import { uiSlice } from "@veta/frontend/store/uiSlice";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it } from "vite-plus/test";

const makeStore = () =>
  configureStore({ reducer: { channels: channelsSlice.reducer, ui: uiSlice.reducer } });

const wrapper =
  (store: ReturnType<typeof makeStore>) =>
  ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <ChannelContext.Provider
        value={{ instanceId: "p", panelType: "price-fan", incoming: 1, outgoing: null }}
      >
        {children}
      </ChannelContext.Provider>
    </Provider>
  );

const bondsOnly = (s: string) => s.startsWith("US");

describe("useLinkedSymbol", () => {
  it("starts from the fallback and follows the linked channel", () => {
    const store = makeStore();
    const { result } = renderHook(() => useLinkedSymbol("AAPL"), { wrapper: wrapper(store) });
    expect(result.current.value).toBe("AAPL");
    act(() => {
      store.dispatch(channelUpdated({ channel: 1, patch: { selectedAsset: "MSFT" } }));
    });
    expect(result.current.value).toBe("MSFT");
  });

  it("ignores linked instruments the panel cannot show", () => {
    const store = makeStore();
    const { result } = renderHook(() => useLinkedSymbol("US10Y", bondsOnly), {
      wrapper: wrapper(store),
    });
    act(() => {
      store.dispatch(channelUpdated({ channel: 1, patch: { selectedAsset: "AAPL" } }));
    });
    expect(result.current.value).toBe("US10Y");
    act(() => {
      store.dispatch(channelUpdated({ channel: 1, patch: { selectedAsset: "US2Y" } }));
    });
    expect(result.current.value).toBe("US2Y");
  });

  it("keeps a manual choice until the link changes again", () => {
    const store = makeStore();
    store.dispatch(channelUpdated({ channel: 1, patch: { selectedAsset: "MSFT" } }));
    const { result } = renderHook(() => useLinkedSymbol("AAPL"), { wrapper: wrapper(store) });
    expect(result.current.value).toBe("MSFT");
    act(() => {
      result.current.value = "NVDA";
    });
    expect(result.current.value).toBe("NVDA");
  });

  it("takes a linked symbol once the panel's instrument list has loaded", () => {
    const store = makeStore();
    store.dispatch(channelUpdated({ channel: 1, patch: { selectedAsset: "MSFT" } }));
    let known = new Set<string>();
    const { result, rerender } = renderHook(() => useLinkedSymbol("AAPL", (s) => known.has(s)), {
      wrapper: wrapper(store),
    });
    expect(result.current.value).toBe("AAPL");
    known = new Set(["AAPL", "MSFT"]);
    rerender();
    expect(result.current.value).toBe("MSFT");
  });
});
