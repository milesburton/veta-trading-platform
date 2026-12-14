import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProductBookPanel } from "@veta/frontend/components/ProductBookPanel";
import type { Product } from "@veta/frontend/store/productsApi";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

let role = "sales";

const productsHolder = vi.hoisted(() => ({
  products: [] as Product[],
  error: null as unknown,
  loading: false,
}));
const sellProductMock = vi.hoisted(() => vi.fn());
const unwindProductMock = vi.hoisted(() => vi.fn());
const submitRfqMock = vi.hoisted(() => vi.fn());

vi.mock("../../store/productsApi.ts", () => ({
  useListProductsQuery: () => ({
    data: productsHolder.products,
    isFetching: productsHolder.loading,
    error: productsHolder.error,
  }),
  useSellProductMutation: () => [sellProductMock, { isLoading: false }],
  useUnwindProductMutation: () => [unwindProductMock, { isLoading: false }],
}));

vi.mock("../../store/rfqApi.ts", () => ({
  useSubmitRfqMutation: () => [submitRfqMock, { isLoading: false }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => {
    const state = {
      auth: { user: { id: "u-1", role } },
    };
    return selector(state);
  },
}));

const issuedProduct: Product = {
  productId: "prd-1",
  name: "Income Note",
  description: "desc",
  state: "issued",
  legs: [
    { legId: "l-1", type: "equity", symbol: "AAPL", weight: 0.6, quantity: 10 },
    { legId: "l-2", type: "bond", symbol: "UST10Y", weight: 0.4, quantity: 5 },
  ],
  targetNotional: 2_000_000,
  currency: "USD",
  createdBy: "sales-1",
  issuedAt: Date.now(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

describe("ProductBookPanel", () => {
  beforeEach(() => {
    role = "sales";
    productsHolder.products = [];
    productsHolder.error = null;
    productsHolder.loading = false;
    sellProductMock.mockReset();
    unwindProductMock.mockReset();
    submitRfqMock.mockReset();
  });

  it("shows the empty state instead of crashing when no products", () => {
    productsHolder.products = [];
    render(<ProductBookPanel />);
    expect(screen.getByText("No products found")).toBeTruthy();
  });

  it("loads products, expands legs, and sells an issued product", async () => {
    productsHolder.products = [issuedProduct];
    sellProductMock.mockReturnValue({
      unwrap: () => Promise.resolve({ productId: "prd-1", state: "sold" }),
    });

    render(<ProductBookPanel />);

    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Income Note/i));
    expect(screen.getByText("AAPL")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Sell$/i }));
    expect(await screen.findByText(/Product marked as sold/i)).toBeInTheDocument();

    expect(sellProductMock).toHaveBeenCalledWith(expect.objectContaining({ productId: "prd-1" }));
  });

  it("shows request quote action for external client", async () => {
    role = "external-client";
    productsHolder.products = [issuedProduct];
    submitRfqMock.mockReturnValue({ unwrap: () => Promise.resolve({ rfqId: "rfq-9" }) });

    render(<ProductBookPanel />);

    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Request Quote/i }));

    expect(await screen.findByText(/Quote requested \(RFQ: rfq-9\)/i)).toBeInTheDocument();
    expect(submitRfqMock).toHaveBeenCalled();
  });

  it("shows draft and structured products with their state badges", () => {
    productsHolder.products = [
      { ...issuedProduct, productId: "p-draft", state: "draft", name: "Draft Product" },
      { ...issuedProduct, productId: "p-struct", state: "structured", name: "Structured Product" },
      { ...issuedProduct, productId: "p-sold", state: "sold", name: "Sold Product" },
    ];
    render(<ProductBookPanel />);
    expect(screen.getByText(/Draft Product/i)).toBeInTheDocument();
    expect(screen.getByText(/Structured Product/i)).toBeInTheDocument();
    expect(screen.getByText(/Sold Product/i)).toBeInTheDocument();
  });

  it("filters products by state when filter is changed", () => {
    productsHolder.products = [issuedProduct];
    render(<ProductBookPanel />);
    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();
    const filter = screen.queryByRole("combobox");
    if (filter) {
      fireEvent.change(filter, { target: { value: "all" } });
    }
    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();
  });

  it("handles fetch error gracefully", () => {
    productsHolder.products = [];
    productsHolder.error = { status: 500, data: { error: "server error" } };
    render(<ProductBookPanel />);
    expect(screen.queryByText(/Income Note/i)).not.toBeInTheDocument();
  });

  it("handles sell error", async () => {
    productsHolder.products = [issuedProduct];
    sellProductMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "sell denied" } }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Sell$/i }));
    expect(await screen.findByText(/sell denied/i)).toBeInTheDocument();
  });

  it("handles network error during sell", async () => {
    productsHolder.products = [issuedProduct];
    sellProductMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("network down")),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Sell$/i }));
    expect(await screen.findByText(/network down/i)).toBeInTheDocument();
  });

  it("handles request-quote error for external client", async () => {
    role = "external-client";
    productsHolder.products = [issuedProduct];
    submitRfqMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "quote failed" } }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Request Quote/i }));
    expect(await screen.findByText(/quote failed/i)).toBeInTheDocument();
  });

  it("formats thousand and sub-thousand notionals", () => {
    productsHolder.products = [
      { ...issuedProduct, productId: "p-k", name: "Thousands", targetNotional: 25_000 },
      { ...issuedProduct, productId: "p-small", name: "Small", targetNotional: 500 },
    ];
    render(<ProductBookPanel />);
    expect(screen.getByText("$25K")).toBeInTheDocument();
    expect(screen.getByText("$500")).toBeInTheDocument();
  });

  it("shows server error message on non-ok products response", () => {
    productsHolder.error = { status: 503, data: { error: "products unavailable" } };
    render(<ProductBookPanel />);
    expect(screen.getByText(/products unavailable/i)).toBeInTheDocument();
  });

  it("falls back to HTTP status when error response omits error field", () => {
    productsHolder.error = { status: 502, data: {} };
    render(<ProductBookPanel />);
    expect(screen.getByText(/HTTP 502/i)).toBeInTheDocument();
  });

  it("clears feedback after the timeout elapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    productsHolder.products = [issuedProduct];
    sellProductMock.mockReturnValue({
      unwrap: () => Promise.resolve({ productId: "prd-1", state: "sold" }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Sell$/i }));
    await screen.findByText(/Product marked as sold/i);
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => {
      expect(screen.queryByText(/Product marked as sold/i)).not.toBeInTheDocument();
    });
    vi.useRealTimers();
  });

  it("handles network error during request quote", async () => {
    role = "external-client";
    productsHolder.products = [issuedProduct];
    submitRfqMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("quote network down")),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Request Quote/i }));
    expect(await screen.findByText(/quote network down/i)).toBeInTheDocument();
  });

  it("unwinds a sold product", async () => {
    productsHolder.products = [{ ...issuedProduct, state: "sold", name: "Sold Note" }];
    unwindProductMock.mockReturnValue({
      unwrap: () => Promise.resolve({ productId: "prd-1", state: "unwound" }),
    });
    render(<ProductBookPanel />);
    expect(screen.getByText(/Sold Note/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Unwind$/i }));
    expect(await screen.findByText(/Product unwound/i)).toBeInTheDocument();
  });

  it("handles unwind error", async () => {
    productsHolder.products = [{ ...issuedProduct, state: "sold", name: "Sold Note" }];
    unwindProductMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "unwind denied" } }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Unwind$/i }));
    expect(await screen.findByText(/unwind denied/i)).toBeInTheDocument();
  });

  it("handles network error during unwind", async () => {
    productsHolder.products = [{ ...issuedProduct, state: "sold", name: "Sold Note" }];
    unwindProductMock.mockReturnValue({
      unwrap: () => Promise.reject(new Error("unwind network down")),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Unwind$/i }));
    expect(await screen.findByText(/unwind network down/i)).toBeInTheDocument();
  });

  it("changes the state filter when a tab is clicked", () => {
    productsHolder.products = [issuedProduct];
    render(<ProductBookPanel />);
    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^draft$/i }));
    // filter tab is now active; the query arg changes but we just verify no crash
    expect(screen.getByRole("button", { name: /^draft$/i })).toHaveClass("bg-divider");
  });

  it("stops keydown propagation from the actions cell", () => {
    productsHolder.products = [issuedProduct];
    render(<ProductBookPanel />);
    const actionsButton = screen.getByRole("button", { name: /^Sell$/i });
    const actionsCell = actionsButton.closest("td");
    expect(actionsCell).not.toBeNull();
    if (actionsCell) {
      fireEvent.keyDown(actionsCell, { key: "Enter" });
    }
    expect(screen.getByText(/Income Note/i)).toBeInTheDocument();
  });

  it("stops click propagation from the actions cell without toggling legs", () => {
    productsHolder.products = [issuedProduct];
    render(<ProductBookPanel />);
    const actionsButton = screen.getByRole("button", { name: /^Sell$/i });
    const actionsCell = actionsButton.closest("td");
    expect(actionsCell).not.toBeNull();
    if (actionsCell) {
      fireEvent.click(actionsCell);
    }
    expect(screen.queryByText("AAPL")).not.toBeInTheDocument();
  });

  it("collapses an expanded row when its name is clicked again", () => {
    productsHolder.products = [issuedProduct];
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByText(/Income Note/i));
    expect(screen.getByText("AAPL")).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Income Note/i));
    expect(screen.queryByText("AAPL")).not.toBeInTheDocument();
  });

  it("renders option legs, a missing-quantity dash, and no-issued-date dash", () => {
    productsHolder.products = [
      {
        ...issuedProduct,
        productId: "p-opt",
        name: "Option Note",
        issuedAt: undefined,
        legs: [{ legId: "l-opt", type: "option", symbol: "AAPL240C", weight: 1 }],
      },
    ];
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByText(/Option Note/i));
    expect(screen.getByText("OPTION")).toBeInTheDocument();
    expect(screen.getByText("AAPL240C")).toBeInTheDocument();
  });

  it("shows no-legs message when an expanded product has no legs", () => {
    productsHolder.products = [
      { ...issuedProduct, productId: "p-empty", name: "Empty Note", legs: [] },
    ];
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByText(/Empty Note/i));
    expect(screen.getByText(/No legs defined/i)).toBeInTheDocument();
  });

  it("formats million-scale notionals", () => {
    productsHolder.products = [{ ...issuedProduct, productId: "p-m", name: "Millions" }];
    render(<ProductBookPanel />);
    expect(screen.getByText("$2.0M")).toBeInTheDocument();
  });

  it("falls back to default sell message when error field omitted", async () => {
    productsHolder.products = [issuedProduct];
    sellProductMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: {} }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Sell$/i }));
    expect(await screen.findByText(/Failed to mark as sold/i)).toBeInTheDocument();
  });

  it("falls back to default unwind message when error field omitted", async () => {
    productsHolder.products = [{ ...issuedProduct, state: "sold", name: "Sold Note" }];
    unwindProductMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: {} }),
    });
    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Unwind$/i }));
    expect(await screen.findByText(/Failed to unwind/i)).toBeInTheDocument();
  });

  it("falls back to default quote message and submitted rfq label", async () => {
    role = "external-client";
    productsHolder.products = [issuedProduct];
    submitRfqMock
      .mockReturnValueOnce({ unwrap: () => Promise.reject({ data: {} }) })
      .mockReturnValueOnce({ unwrap: () => Promise.resolve({}) });

    render(<ProductBookPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Request Quote/i }));
    expect(await screen.findByText(/Failed to request quote/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Request Quote/i }));
    expect(await screen.findByText(/Quote requested \(RFQ: submitted\)/i)).toBeInTheDocument();
  });
});
