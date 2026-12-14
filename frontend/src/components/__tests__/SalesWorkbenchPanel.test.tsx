import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SellSideRfq } from "@veta/frontend/components/rfq/shared";
import { SalesWorkbenchPanel } from "@veta/frontend/components/SalesWorkbenchPanel";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const rfqsHolder = vi.hoisted(() => ({ rfqs: [] as SellSideRfq[] }));
const routeRfqMock = vi.hoisted(() => vi.fn());
const markupRfqMock = vi.hoisted(() => vi.fn());
const rejectRfqMock = vi.hoisted(() => vi.fn());

vi.mock("../../store/rfqApi.ts", () => ({
  useListRfqsQuery: () => ({
    data: rfqsHolder.rfqs,
    isFetching: false,
  }),
  useRouteRfqMutation: () => [routeRfqMock, { isLoading: false }],
  useMarkupRfqMutation: () => [markupRfqMock, { isLoading: false }],
  useRejectRfqMutation: () => [rejectRfqMock, { isLoading: false }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => {
    const state = {
      auth: {
        user: {
          id: "sales-1",
          name: "Sales User",
          role: "trader",
          avatar_emoji: "S",
        },
      },
    };
    return selector(state);
  },
}));

function makeRfq(overrides: Partial<SellSideRfq> = {}): SellSideRfq {
  return {
    rfqId: "rfq-1",
    state: "CLIENT_REQUEST",
    clientUserId: "client-a",
    asset: "AAPL",
    side: "BUY",
    quantity: 100,
    createdAt: Date.now() - 5000,
    ts: Date.now() - 5000,
    ...overrides,
  };
}

beforeEach(() => {
  rfqsHolder.rfqs = [];
  routeRfqMock.mockReset();
  markupRfqMock.mockReset();
  rejectRfqMock.mockReset();
});

describe("SalesWorkbenchPanel", () => {
  it("shows empty state when no RFQs are available", () => {
    rfqsHolder.rfqs = [];
    render(<SalesWorkbenchPanel />);
    expect(screen.getByText(/No RFQs in the system/i)).toBeInTheDocument();
    expect(screen.getByText(/0 RFQs/i)).toBeInTheDocument();
  });

  it("routes an actionable RFQ", async () => {
    rfqsHolder.rfqs = [makeRfq()];
    routeRfqMock.mockReturnValue({ unwrap: () => Promise.resolve() });

    render(<SalesWorkbenchPanel />);

    await screen.findByText("rfq-1");
    fireEvent.click(screen.getByRole("button", { name: "Route" }));

    await waitFor(() => {
      expect(routeRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({ rfqId: "rfq-1", salesUserId: "sales-1" })
      );
    });
  });

  it("submits markup and shows computed client price", async () => {
    rfqsHolder.rfqs = [
      makeRfq({ state: "SALES_MARKUP", salesUserId: "sales-1", dealerBestPrice: 100 }),
    ];
    markupRfqMock.mockReturnValue({ unwrap: () => Promise.resolve() });

    render(<SalesWorkbenchPanel />);

    await screen.findByText(/Apply Markup/i);
    fireEvent.change(screen.getByLabelText(/Markup \(bps\)/i), {
      target: { value: "50" },
    });
    expect(screen.getByText("$100.50")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Send Quote to Client/i }));

    await waitFor(() => {
      expect(markupRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({ rfqId: "rfq-1", salesUserId: "sales-1", markupBps: 50 })
      );
    });
  });

  it("shows backend error when route action fails", async () => {
    rfqsHolder.rfqs = [makeRfq()];
    routeRfqMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "cannot route" } }),
    });

    render(<SalesWorkbenchPanel />);

    await screen.findByText("rfq-1");
    fireEvent.click(screen.getByRole("button", { name: "Route" }));

    expect(await screen.findByText("cannot route")).toBeInTheDocument();
  });

  it("shows second age for fresh RFQs", () => {
    rfqsHolder.rfqs = [makeRfq({ createdAt: Date.now() - 5_000 })];
    render(<SalesWorkbenchPanel />);
    expect(screen.getByText(/^\d+s$/)).toBeInTheDocument();
  });

  it("shows minute age for older RFQs", () => {
    rfqsHolder.rfqs = [makeRfq({ createdAt: Date.now() - 5 * 60_000 })];
    render(<SalesWorkbenchPanel />);
    expect(screen.getByText(/^5m$/)).toBeInTheDocument();
  });

  it("shows hour age for very old RFQs", () => {
    rfqsHolder.rfqs = [makeRfq({ createdAt: Date.now() - 2 * 3_600_000 })];
    render(<SalesWorkbenchPanel />);
    expect(screen.getByText(/^2h$/)).toBeInTheDocument();
  });

  it("shows thrown error message when route action rejects", async () => {
    rfqsHolder.rfqs = [makeRfq()];
    routeRfqMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("network down")),
    });

    render(<SalesWorkbenchPanel />);

    await screen.findByText("rfq-1");
    fireEvent.click(screen.getByRole("button", { name: "Route" }));

    expect(await screen.findByText("network down")).toBeInTheDocument();
  });

  it("shows backend error when markup action fails", async () => {
    rfqsHolder.rfqs = [
      makeRfq({ state: "SALES_MARKUP", salesUserId: "sales-1", dealerBestPrice: 100 }),
    ];
    markupRfqMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "cannot markup" } }),
    });

    render(<SalesWorkbenchPanel />);

    await screen.findByText(/Apply Markup/i);
    fireEvent.click(screen.getByRole("button", { name: /Send Quote to Client/i }));

    expect(await screen.findByText("cannot markup")).toBeInTheDocument();
  });

  it("rejects an RFQ from the incoming table", async () => {
    rfqsHolder.rfqs = [makeRfq()];
    rejectRfqMock.mockReturnValue({ unwrap: () => Promise.resolve() });

    render(<SalesWorkbenchPanel />);

    await screen.findByText("rfq-1");
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(rejectRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({ rfqId: "rfq-1", rejectedBy: "sales-1" })
      );
    });
  });

  it("clears selection and shows error when reject throws", async () => {
    rfqsHolder.rfqs = [
      makeRfq({ state: "SALES_MARKUP", salesUserId: "sales-1", dealerBestPrice: 100 }),
    ];
    rejectRfqMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("reject failed")),
    });

    render(<SalesWorkbenchPanel />);

    await screen.findByText(/Apply Markup/i);
    const rejectButtons = screen.getAllByRole("button", { name: /^Reject$/ });
    fireEvent.click(rejectButtons[rejectButtons.length - 1]);

    expect(await screen.findByText("reject failed")).toBeInTheDocument();
  });

  it("toggles row selection on click", () => {
    rfqsHolder.rfqs = [makeRfq({ rfqId: "rfq-7", state: "CLIENT_CONFIRMATION" })];

    render(<SalesWorkbenchPanel />);

    const cell = screen.getByText("rfq-7");
    const row = cell.closest("tr") as HTMLTableRowElement;
    fireEvent.click(row);
    expect(row.className).toContain("bg-panel");
    fireEvent.click(row);
    expect(row.className).not.toContain("bg-panel");
  });

  it("opens markup section from the row Markup button", () => {
    rfqsHolder.rfqs = [
      makeRfq({
        rfqId: "rfq-a",
        state: "SALES_MARKUP",
        salesUserId: "sales-1",
        dealerBestPrice: 100,
      }),
      makeRfq({
        rfqId: "rfq-b",
        state: "SALES_MARKUP",
        salesUserId: "sales-1",
        dealerBestPrice: 200,
      }),
    ];

    render(<SalesWorkbenchPanel />);

    const markupButtons = screen.getAllByRole("button", { name: "Markup" });
    fireEvent.click(markupButtons[1]);

    expect(screen.getByText(/Apply Markup, rfq-b/i)).toBeInTheDocument();
  });

  it("renders empty state when no RFQs", () => {
    rfqsHolder.rfqs = [];
    render(<SalesWorkbenchPanel />);
    expect(screen.queryByText("rfq-1")).not.toBeInTheDocument();
  });
});
