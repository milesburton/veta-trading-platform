import { fireEvent, render, screen } from "@testing-library/react";
import { ChildOrdersPanel } from "@veta/frontend/components/ChildOrdersPanel";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const broadcast = vi.fn();
let selectedOrderId: string | null = "parent-1";
let rows: unknown[] = [];

vi.mock("../../contexts/ChannelContext.tsx", () => ({
  useChannelContext: () => ({ incoming: null, outgoing: null }),
}));

vi.mock("../../hooks/useChannelIn.ts", () => ({
  useChannelIn: () => ({ selectedOrderId }),
}));

vi.mock("../../hooks/useChannelOut.ts", () => ({
  useChannelOut: () => broadcast,
}));

vi.mock("../../hooks/useColumnLayout.ts", () => ({
  useColumnLayout: () => ({
    orderedCols: [
      { key: "time", label: "Time" },
      { key: "status", label: "Status" },
    ],
    frozenColumns: [],
    getWidth: () => 90,
    getStickyProps: () => null,
    onResize: () => {},
    onReorder: () => {},
    onToggleFreeze: () => {},
  }),
}));

vi.mock("../../store/gridApi.ts", () => ({
  useQueryGridQuery: () => ({ data: { rows } }),
}));

vi.mock("../grid/ResizableHeader.tsx", () => ({
  ResizableHeader: ({ children }: { children: React.ReactNode }) => <th>{children}</th>,
}));

describe("ChildOrdersPanel", () => {
  beforeEach(() => {
    broadcast.mockReset();
    selectedOrderId = "parent-1";
    rows = [];
  });

  it("shows guidance when no parent order is selected", () => {
    selectedOrderId = null;
    render(<ChildOrdersPanel />);

    expect(screen.getByText(/Link an incoming channel/i)).toBeInTheDocument();
  });

  it("shows empty child state when parent has no children", () => {
    rows = [
      {
        id: "parent-1",
        asset: "AAPL",
        side: "BUY",
        quantity: 1000,
        children: [],
      },
    ];

    render(<ChildOrdersPanel />);

    expect(screen.getByText(/AAPL BUY 1000/i)).toBeInTheDocument();
    expect(screen.getByText(/No execution slices yet/i)).toBeInTheDocument();
  });

  it("renders child rows and broadcasts selected child id", () => {
    rows = [
      {
        id: "parent-1",
        asset: "AAPL",
        side: "BUY",
        quantity: 1000,
        children: [
          {
            id: "child-1-abcdef123456",
            submittedAt: Date.now(),
            quantity: 100,
            avgFillPrice: 150.12,
            limitPrice: 150.1,
            filled: 100,
            venue: "XNAS",
            status: "filled",
            counterparty: "MM1",
            liquidityFlag: "MAKER",
            commissionUSD: 0.5,
            settlementDate: "T+2",
          },
        ],
      },
    ];

    render(<ChildOrdersPanel />);

    expect(screen.getByText(/filled/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/filled/i));

    expect(broadcast).toHaveBeenCalledWith({
      selectedOrderId: "child-1-abcdef123456",
    });
  });

  it("renders multiple child rows with different statuses", () => {
    rows = [
      {
        id: "parent-1",
        asset: "AAPL",
        side: "BUY",
        quantity: 1000,
        children: [
          {
            id: "child-2-aaaaaa",
            submittedAt: Date.now() - 5000,
            quantity: 100,
            limitPrice: 150,
            filled: 0,
            status: "working",
          },
          {
            id: "child-3-bbbbbb",
            submittedAt: Date.now() - 10_000,
            quantity: 100,
            limitPrice: 150,
            filled: 100,
            avgFillPrice: 149.95,
            status: "filled",
            venue: "NYSE",
            liquidityFlag: "TAKER",
          },
          {
            id: "child-4-cccccc",
            submittedAt: Date.now() - 15_000,
            quantity: 100,
            limitPrice: 150,
            filled: 0,
            status: "rejected",
          },
        ],
      },
    ];
    render(<ChildOrdersPanel />);
    expect(screen.getByText(/working/i)).toBeInTheDocument();
    expect(screen.getByText(/rejected/i)).toBeInTheDocument();
  });

  it("marks a slice that is resting on the venue", () => {
    rows = [
      {
        id: "parent-1",
        asset: "AAPL",
        side: "BUY",
        quantity: 1000,
        children: [
          {
            id: "child-rest",
            submittedAt: Date.now(),
            quantity: 100,
            limitPrice: 150.1,
            filled: 30,
            status: "working",
            restsUntil: Date.now() + 60_000,
          },
        ],
      },
    ];

    render(<ChildOrdersPanel />);

    const badge = screen.getByTestId("child-status-child-rest");
    expect(badge).toHaveTextContent("resting");
    expect(badge.getAttribute("title")).toMatch(/70 left at 150\.1/);
  });

  it("handles SELL parent and renders correct header", () => {
    rows = [
      {
        id: "parent-1",
        asset: "MSFT",
        side: "SELL",
        quantity: 50,
        children: [],
      },
    ];
    render(<ChildOrdersPanel />);
    expect(screen.getByText(/MSFT SELL 50/i)).toBeInTheDocument();
  });
});
