import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PanelMenu } from "@veta/frontend/components/PanelMenu";
import { ChannelContext } from "@veta/frontend/contexts/ChannelContext";
import { windowSlice } from "@veta/frontend/store/windowSlice";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const popOutTab = vi.fn(() => true);

vi.mock("../DashboardLayout.tsx", () => ({
  useDashboard: () => ({ popOutTab }),
}));

function makeStore() {
  return configureStore({
    reducer: {
      windows: windowSlice.reducer,
    },
  });
}

function renderMenu(store = makeStore()) {
  render(
    <Provider store={store}>
      <ChannelContext.Provider
        value={{
          instanceId: "panel-123",
          panelType: "market-ladder",
          outgoing: null,
          incoming: null,
        }}
      >
        <PanelMenu />
      </ChannelContext.Provider>
    </Provider>
  );
  return store;
}

describe("PanelMenu", () => {
  beforeEach(() => {
    popOutTab.mockClear();
  });

  it("opens actions menu and closes on Escape", () => {
    renderMenu();

    fireEvent.click(screen.getByRole("button", { name: /Panel actions/i }));
    expect(screen.getByRole("menu", { name: /Panel actions menu/i })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: /Panel actions menu/i })).not.toBeInTheDocument();
  });

  it("opens dialog from menu", async () => {
    const store = renderMenu();

    fireEvent.click(screen.getByRole("button", { name: /Panel actions/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Open in dialog/i }));

    await waitFor(() => {
      expect(store.getState().windows.dialogs["panel-123"]?.open).toBe(true);
      expect(store.getState().windows.dialogs["panel-123"]?.panelType).toBe("market-ladder");
    });
  });

  it("New window pops the tab out through the dashboard (which restores it on close)", () => {
    renderMenu();

    fireEvent.click(screen.getByRole("button", { name: /Panel actions/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /New window/i }));

    expect(popOutTab).toHaveBeenCalledWith("panel-123", "market-ladder");
    expect(screen.queryByRole("menu", { name: /Panel actions menu/i })).not.toBeInTheDocument();
  });

  it("shows and handles close dialog action when already open", async () => {
    const store = makeStore();
    store.dispatch(
      windowSlice.actions.panelDialogOpened({
        panelId: "panel-123",
        panelType: "market-ladder",
      })
    );

    renderMenu(store);
    fireEvent.click(screen.getByRole("button", { name: /Panel actions/i }));

    expect(screen.getByRole("menuitem", { name: /Close dialog/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: /Close dialog/i }));

    await waitFor(() => {
      expect(store.getState().windows.dialogs["panel-123"]?.open).toBe(false);
    });
  });

  it("clicking outside closes menu", () => {
    renderMenu();
    fireEvent.click(screen.getByRole("button", { name: /Panel actions/i }));
    expect(screen.getByRole("menu", { name: /Panel actions menu/i })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    // No throw, backdrop click handled
    expect(screen.queryByRole("menu", { name: /Panel actions menu/i })).not.toBeInTheDocument();
  });
});
