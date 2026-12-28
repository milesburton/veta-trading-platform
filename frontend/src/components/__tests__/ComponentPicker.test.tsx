import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen } from "@testing-library/react";
import { ComponentPicker } from "@veta/frontend/components/ComponentPicker";
import type { PanelId } from "@veta/frontend/components/DashboardLayout";
import { DashboardContext, DEFAULT_LAYOUT } from "@veta/frontend/components/DashboardLayout";
import { authSlice } from "@veta/frontend/store/authSlice";
import { Model } from "flexlayout-react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vite-plus/test";

const setDraggedPanelId = vi.fn();
const clearDraggedPanelId = vi.fn();

vi.mock("../panelDragState.ts", () => ({
  setDraggedPanelId: (id: string) => setDraggedPanelId(id),
  clearDraggedPanelId: () => clearDraggedPanelId(),
}));

function makeStore(
  role:
    | "trader"
    | "desk-head"
    | "risk-manager"
    | "admin"
    | "compliance"
    | "sales"
    | "external-client"
    | "viewer" = "trader",
  tradingStyle: "high_touch" | "low_touch" | "fi_voice" | "oversight" | undefined = "high_touch"
) {
  const store = configureStore({ reducer: { auth: authSlice.reducer } });
  store.dispatch(
    authSlice.actions.setUser({
      id: `${role}-1`,
      name: `${role} user`,
      role,
      avatar_emoji: "TE",
    })
  );
  if (role === "trader") {
    store.dispatch(
      authSlice.actions.setLimits({
        max_order_qty: 10_000,
        max_daily_notional: 1_000_000,
        allowed_strategies: ["LIMIT", "TWAP", "POV", "VWAP"],
        allowed_desks: ["equity"],
        dark_pool_access: false,
        trading_style: tradingStyle,
        primary_desk: "equity-cash",
      })
    );
  }
  return store;
}

// ─── Helper: render ComponentPicker with a custom context value ───────────────

function renderPicker(overrides?: {
  activePanelIds?: Set<PanelId>;
  addPanel?: (id: PanelId) => void;
  removePanel?: (id: PanelId) => void;
  resetLayout?: () => void;
  store?: ReturnType<typeof makeStore>;
}) {
  const defaultActive = new Set(DEFAULT_LAYOUT.map((l) => l.i as PanelId));
  const addPanel = overrides?.addPanel ?? vi.fn();
  const removePanel = overrides?.removePanel ?? vi.fn();
  const resetLayout = overrides?.resetLayout ?? vi.fn();
  const activePanelIds = overrides?.activePanelIds ?? defaultActive;
  const store = overrides?.store ?? makeStore();

  const utils = render(
    <Provider store={store}>
      <DashboardContext.Provider
        value={{
          layout: DEFAULT_LAYOUT,
          setLayout: vi.fn(),
          activePanelIds,
          addPanel,
          removePanel,
          removeTabById: vi.fn(),
          popOutTab: vi.fn(),
          resetLayout,
          storageKey: "dashboard-layout",
          model: Model.fromJson({
            global: {},
            layout: { type: "row", children: [] },
          }),
          setModel: vi.fn(),
        }}
      >
        <ComponentPicker />
      </DashboardContext.Provider>
    </Provider>
  );
  return { ...utils, addPanel, removePanel, resetLayout };
}

function openDropdown() {
  fireEvent.click(screen.getByRole("button", { name: /add panel/i }));
}

// Helper: find a picker button whose label starts with the given prefix
function getPickerBtn(prefix: string) {
  return screen.getByText(new RegExp(`^${prefix}`)).closest("button");
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ComponentPicker – toggle open/closed", () => {
  it("renders an Add Panel button", () => {
    renderPicker();
    expect(screen.getByRole("button", { name: /add panel/i })).toBeInTheDocument();
  });

  it("does not show the dropdown before clicking", () => {
    renderPicker();
    expect(screen.queryByText(/^Market Ladder/)).not.toBeInTheDocument();
  });

  it("shows the panel list after clicking the Panels button", () => {
    renderPicker();
    openDropdown();
    expect(screen.getByText(/^Market Ladder/)).toBeInTheDocument();
  });

  it("shows cross-style panels to high-touch traders but not Algo Monitor", () => {
    renderPicker();
    openDropdown();
    expect(screen.getByText(/^Market Ladder/)).toBeInTheDocument();
    expect(screen.getByText(/^Order Ticket/)).toBeInTheDocument();
    expect(screen.getByText(/^Orders/)).toBeInTheDocument();
    expect(screen.getByText(/^Observability/)).toBeInTheDocument();
    expect(screen.getByText(/^Price Chart/)).toBeInTheDocument();
    expect(screen.getByText(/^Market Depth/)).toBeInTheDocument();
    expect(screen.getByText(/^News & Signals/)).toBeInTheDocument();
    expect(screen.queryByText(/^Algo Monitor/)).not.toBeInTheDocument();
  });

  it("low-touch traders see Algo Monitor but not Order Ticket", () => {
    render(
      <Provider store={makeStore("trader", "low_touch")}>
        <DashboardContext.Provider
          value={{
            layout: DEFAULT_LAYOUT,
            setLayout: vi.fn(),
            activePanelIds: new Set([]),
            addPanel: vi.fn(),
            removePanel: vi.fn(),
            removeTabById: vi.fn(),
            popOutTab: vi.fn(),
            resetLayout: vi.fn(),
            storageKey: "dashboard-layout",
            model: Model.fromJson({ global: {}, layout: { type: "row", children: [] } }),
            setModel: vi.fn(),
          }}
        >
          <ComponentPicker />
        </DashboardContext.Provider>
      </Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: /add panel/i }));
    expect(screen.getByText(/^Algo Monitor/)).toBeInTheDocument();
    expect(screen.queryByText(/^Order Ticket/)).not.toBeInTheDocument();
  });

  it("closes dropdown when clicking the backdrop", () => {
    renderPicker();
    openDropdown();
    expect(screen.getByText(/^Market Ladder/)).toBeInTheDocument();
    // The backdrop button has aria-label "Close panel picker"
    fireEvent.click(screen.getByLabelText("Close panel picker"));
    expect(screen.queryByText(/^Market Ladder/)).not.toBeInTheDocument();
  });

  it("closes dropdown on Escape and reports expanded state", () => {
    renderPicker();
    const toggle = screen.getByTitle("Add a panel to the workspace");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    openDropdown();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText(/^Market Ladder/)).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("does not show a reset layout button inside the dropdown", () => {
    renderPicker();
    openDropdown();
    expect(screen.queryByText(/reset to default layout/i)).not.toBeInTheDocument();
  });
});

describe("ComponentPicker – active/hidden state", () => {
  it("disables singleton panels that are already open", () => {
    // order-ticket is a singleton; if it is already open the button should be disabled
    renderPicker({ activePanelIds: new Set(["order-ticket"]) });
    openDropdown();
    const btn = getPickerBtn("Order Ticket");
    expect(btn).toBeDisabled();
  });

  it("enables singleton panels that are not yet open", () => {
    renderPicker({ activePanelIds: new Set([]) });
    openDropdown();
    const btn = getPickerBtn("Order Ticket");
    expect(btn).not.toBeDisabled();
  });

  it("always enables non-singleton panels regardless of open state", () => {
    // market-ladder is not a singleton, can have multiple instances
    renderPicker({ activePanelIds: new Set(["market-ladder"]) });
    openDropdown();
    const btn = getPickerBtn("Market Ladder");
    expect(btn).not.toBeDisabled();
  });
});

describe("ComponentPicker – add panels", () => {
  it("calls addPanel when clicking an enabled panel", () => {
    const addPanel = vi.fn();
    renderPicker({ activePanelIds: new Set([]), addPanel });
    openDropdown();
    const btn = getPickerBtn("Market Ladder");
    if (btn) fireEvent.click(btn);
    expect(addPanel).toHaveBeenCalledWith("market-ladder");
  });

  it("closes the dropdown after adding a panel", () => {
    renderPicker({ activePanelIds: new Set([]) });
    openDropdown();
    expect(screen.getByText(/^Market Ladder/)).toBeInTheDocument();
    const btn = getPickerBtn("Market Ladder");
    if (btn) fireEvent.click(btn);
    expect(screen.queryByText(/^Market Ladder/)).not.toBeInTheDocument();
  });

  it("does not call addPanel when clicking a disabled singleton button", () => {
    const addPanel = vi.fn();
    renderPicker({ activePanelIds: new Set(["order-ticket"]), addPanel });
    openDropdown();
    const btn = getPickerBtn("Order Ticket");
    if (btn) fireEvent.click(btn);
    expect(addPanel).not.toHaveBeenCalled();
  });

  it("admin user sees 'mission control' tag on admin panel option", () => {
    renderPicker({ store: makeStore("admin"), activePanelIds: new Set([]) });
    openDropdown();
    expect(screen.getAllByText(/mission control/i).length).toBeGreaterThan(0);
  });

  it("drag start sets panel transfer payload and closes picker", () => {
    setDraggedPanelId.mockReset();
    renderPicker({ activePanelIds: new Set([]) });
    openDropdown();

    const btn = getPickerBtn("Market Ladder");
    const dataTransfer = {
      setData: vi.fn(),
      effectAllowed: "",
    } as unknown as DataTransfer;

    if (btn) fireEvent.dragStart(btn, { dataTransfer });

    expect(dataTransfer.setData).toHaveBeenCalledWith("text/panel-id", "market-ladder");
    expect(dataTransfer.effectAllowed).toBe("copy");
    expect(setDraggedPanelId).toHaveBeenCalledWith("market-ladder");
    expect(screen.queryByText(/^Market Ladder/)).not.toBeInTheDocument();
  });

  it("drag end clears dragged panel state", () => {
    clearDraggedPanelId.mockReset();
    renderPicker({ activePanelIds: new Set([]) });
    openDropdown();

    const btn = getPickerBtn("Market Ladder");
    if (btn) fireEvent.dragEnd(btn);

    expect(clearDraggedPanelId).toHaveBeenCalled();
  });
});
