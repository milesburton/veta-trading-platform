import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render } from "@testing-library/react";
import { DashboardContext } from "@veta/frontend/components/dashboard/DashboardContext";
import { DashboardLayout } from "@veta/frontend/components/dashboard/DashboardLayout";
import type { PanelId } from "@veta/frontend/components/dashboard/panelRegistry";
import { authSlice } from "@veta/frontend/store/authSlice";
import { channelsSlice } from "@veta/frontend/store/channelsSlice";
import { marketSlice } from "@veta/frontend/store/marketSlice";
import { uiSlice } from "@veta/frontend/store/uiSlice";
import { windowSlice } from "@veta/frontend/store/windowSlice";
import { Model } from "flexlayout-react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@veta/frontend/components/dashboard/panelComponents.ts", () => ({
  getPanelComponent: () => () => null,
}));

function makeStore() {
  return configureStore({
    reducer: {
      auth: authSlice.reducer,
      channels: channelsSlice.reducer,
      market: marketSlice.reducer,
      ui: uiSlice.reducer,
      windows: windowSlice.reducer,
    },
  });
}

const model = Model.fromJson({
  global: {},
  layout: {
    type: "row",
    children: [
      {
        type: "tabset",
        children: [
          {
            type: "tab",
            id: "ladder-1",
            name: "Market Ladder",
            component: "market-ladder",
            config: { panelType: "market-ladder" },
          },
        ],
      },
    ],
  },
});

function renderLayout(popOutTab: (instanceId: string, panelType: string) => boolean) {
  const value = {
    layout: [],
    setLayout: () => {},
    activePanelIds: new Set<PanelId>(),
    addPanel: () => {},
    removePanel: () => {},
    removeTabById: () => {},
    popOutTab,
    resetLayout: () => {},
    storageKey: "",
    model,
    setModel: () => {},
  };
  return render(
    <Provider store={makeStore()}>
      <DashboardContext.Provider value={value}>
        <DashboardLayout />
      </DashboardContext.Provider>
    </Provider>
  );
}

/** A tab button the way flexlayout renders it, which the drag handler reads its label from. */
function fakeTabButton(label: string): HTMLElement {
  const btn = document.createElement("div");
  btn.className = "flexlayout__tab_button";
  btn.setAttribute("data-layout-path", "/r0/ts0/tb0");
  const content = document.createElement("div");
  content.className = "flexlayout__tab_button_content";
  content.textContent = label;
  btn.appendChild(content);
  document.body.appendChild(btn);
  return btn;
}

afterEach(() => {
  for (const el of document.body.querySelectorAll(":scope > .flexlayout__tab_button")) el.remove();
  for (const el of document.body.querySelectorAll(":scope > .flexlayout__drag_rect")) el.remove();
});

describe("DashboardLayout: dragging a tab out of the window", () => {
  it("pops the tab out through popOutTab, so it is restored when the window closes", () => {
    const popOutTab = vi.fn(() => true);
    renderLayout(popOutTab);

    fireEvent.mouseDown(fakeTabButton("Market Ladder"));
    const dragRect = document.createElement("div");
    dragRect.className = "flexlayout__drag_rect";
    document.body.appendChild(dragRect);
    fireEvent.mouseLeave(document, { relatedTarget: null });

    expect(popOutTab).toHaveBeenCalledWith("ladder-1", "market-ladder");
  });
});
