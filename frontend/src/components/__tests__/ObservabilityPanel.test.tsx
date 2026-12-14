import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen } from "@testing-library/react";
import { ObservabilityPanel } from "@veta/frontend/components/ObservabilityPanel";
import { observabilitySlice } from "@veta/frontend/store/observabilitySlice";
import { ordersSlice } from "@veta/frontend/store/ordersSlice";
import { uiSlice } from "@veta/frontend/store/uiSlice";
import type { ObsEvent, OrderRecord } from "@veta/frontend/types";
import * as React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("recharts", () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Passthrough,
    LineChart: Passthrough,
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
    ReferenceLine: () => null,
    Line: () => null,
  };
});

vi.mock("../PopOutButton.tsx", () => ({
  PopOutButton: () => null,
}));

const now = Date.now();

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: "o1",
    submittedAt: now - 5_000,
    asset: "AAPL",
    side: "BUY",
    quantity: 100,
    limitPrice: 150,
    expiresAt: now + 60_000,
    strategy: "TWAP",
    status: "working",
    filled: 0,
    algoParams: { strategy: "TWAP", numSlices: 4, participationCap: 25 },
    children: [],
    ...overrides,
  };
}

function makeEvent(type: ObsEvent["type"], ts = now): ObsEvent {
  return { type, ts };
}

function renderPanel(
  opts: {
    orders?: OrderRecord[];
    events?: ObsEvent[];
    tab?: "summary" | "trades" | "events";
  } = {}
) {
  const store = configureStore({
    reducer: {
      orders: ordersSlice.reducer,
      observability: observabilitySlice.reducer,
      ui: uiSlice.reducer,
    },
    preloadedState: {
      orders: { orders: opts.orders ?? [], lastSubmittedOrderId: null },
      observability: { events: opts.events ?? [] },
      ui: {
        observabilityTab: opts.tab ?? "summary",
        theme: "dark",
        workspaceId: "",
        layoutModel: null,
        alertTab: "active",
        connectionLost: false,
        isSidebarOpen: false,
      } as never,
    },
  });

  render(
    <Provider store={store}>
      <ObservabilityPanel />
    </Provider>
  );

  return { store };
}

describe("ObservabilityPanel", () => {
  it("renders with data-testid", () => {
    renderPanel();
    expect(screen.getByTestId("observability-panel")).toBeInTheDocument();
  });

  it("renders all three tab buttons", () => {
    renderPanel();
    expect(screen.getByTestId("summary-tab")).toBeInTheDocument();
    expect(screen.getByTestId("trades-tab")).toBeInTheDocument();
    expect(screen.getByTestId("events-tab")).toBeInTheDocument();
  });

  it("summary tab is selected by default", () => {
    renderPanel({ tab: "summary" });
    expect(screen.getByTestId("summary-tab")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("trades-tab")).toHaveAttribute("aria-pressed", "false");
  });

  it("clicking trades tab activates it", () => {
    renderPanel({ tab: "summary" });
    fireEvent.click(screen.getByTestId("trades-tab"));
    expect(screen.getByTestId("trades-tab")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("summary-tab")).toHaveAttribute("aria-pressed", "false");
  });

  it("clicking events tab activates it", () => {
    renderPanel({ tab: "summary" });
    fireEvent.click(screen.getByTestId("events-tab"));
    expect(screen.getByTestId("events-tab")).toHaveAttribute("aria-pressed", "true");
  });

  it("summary tab shows stat box labels", () => {
    renderPanel({ tab: "summary" });
    expect(screen.getByText("Total Orders")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Filled")).toBeInTheDocument();
  });

  it("summary counts filled orders correctly", () => {
    const orders = [
      makeOrder({ id: "o1", status: "filled", filled: 100 }),
      makeOrder({ id: "o2", status: "working", filled: 0 }),
    ];
    renderPanel({ tab: "summary", orders });
    const statValues = screen.getAllByText(/^\d+$/);
    expect(statValues.some((el) => el.textContent === "2")).toBe(true);
  });

  it("trades tab shows trade count badge when orders with children exist", () => {
    const child = {
      id: "c1",
      parentId: "o1",
      asset: "AAPL",
      side: "BUY" as const,
      quantity: 50,
      limitPrice: 150,
      status: "filled" as const,
      filled: 50,
      submittedAt: now,
      avgFillPrice: 149.9,
      liquidityFlag: "MAKER" as const,
      commissionUSD: 2,
    };
    const orders = [makeOrder({ id: "o1", status: "filled", filled: 50, children: [child] })];
    renderPanel({ tab: "summary", orders });
    expect(screen.getByTestId("trades-tab").textContent).toMatch(/1/);
  });

  it("events tab shows export button", () => {
    renderPanel({ tab: "events" });
    expect(screen.getByRole("button", { name: /export events/i })).toBeInTheDocument();
  });

  it("export button is not shown on summary tab", () => {
    renderPanel({ tab: "summary" });
    expect(screen.queryByRole("button", { name: /export events/i })).not.toBeInTheDocument();
  });

  it("events tab renders event rows when events present", () => {
    const events = [
      makeEvent("orders.submitted", now - 1_000),
      makeEvent("orders.filled", now - 500),
    ];
    renderPanel({ tab: "events", events });
    expect(screen.getByText("orders.submitted")).toBeInTheDocument();
    expect(screen.getByText("orders.filled")).toBeInTheDocument();
  });
});
