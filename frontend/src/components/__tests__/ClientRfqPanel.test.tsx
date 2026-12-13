import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClientRfqPanel } from "@veta/frontend/components/ClientRfqPanel";
import type { SellSideRfq } from "@veta/frontend/components/rfq/shared";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const rfqsHolder = vi.hoisted(() => ({ rfqs: [] as SellSideRfq[] }));
const submitRfqMock = vi.hoisted(() => vi.fn());
const confirmRfqMock = vi.hoisted(() => vi.fn());
const rejectRfqMock = vi.hoisted(() => vi.fn());
const refetchMock = vi.hoisted(() => vi.fn());

vi.mock("../../store/rfqApi.ts", () => ({
  useListRfqsQuery: () => ({
    data: rfqsHolder.rfqs,
    isFetching: false,
    refetch: refetchMock,
  }),
  useSubmitRfqMutation: () => [submitRfqMock, { isLoading: false }],
  useConfirmRfqMutation: () => [confirmRfqMock, { isLoading: false }],
  useRejectRfqMutation: () => [rejectRfqMock, { isLoading: false }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => {
    const state = {
      auth: {
        user: {
          id: "client-1",
          name: "Client One",
          role: "trader",
          avatar_emoji: "C",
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
    clientUserId: "client-1",
    asset: "AAPL",
    side: "BUY",
    quantity: 100,
    createdAt: Date.now() - 1000,
    ts: Date.now() - 1000,
    ...overrides,
  };
}

beforeEach(() => {
  rfqsHolder.rfqs = [];
  submitRfqMock.mockReset();
  confirmRfqMock.mockReset();
  rejectRfqMock.mockReset();
  refetchMock.mockReset();
});

describe("ClientRfqPanel", () => {
  it("submits an RFQ and shows success feedback", async () => {
    submitRfqMock.mockReturnValue({ unwrap: () => Promise.resolve({ rfqId: "rfq-new" }) });

    render(<ClientRfqPanel />);

    expect(screen.getByText(/No RFQs yet/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Symbol/i), {
      target: { value: "msft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "SELL" }));
    fireEvent.change(screen.getByLabelText(/Quantity/i), {
      target: { value: "250" },
    });
    fireEvent.change(screen.getByLabelText(/Limit Price/i), {
      target: { value: "101.25" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Submit RFQ/i }));

    await waitFor(() => {
      expect(submitRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({
          clientUserId: "client-1",
          asset: "MSFT",
          side: "SELL",
          quantity: 250,
          limitPrice: 101.25,
        })
      );
    });

    expect(await screen.findByText(/RFQ submitted/i)).toBeInTheDocument();
  });

  it("shows API error feedback for failed submit", async () => {
    submitRfqMock.mockReturnValue({
      unwrap: () => Promise.reject({ data: { error: "invalid quantity" } }),
    });

    render(<ClientRfqPanel />);

    fireEvent.click(screen.getByRole("button", { name: /Submit RFQ/i }));

    expect(await screen.findByText("invalid quantity")).toBeInTheDocument();
  });

  it("renders confirmation actions and sends confirm/reject", async () => {
    rfqsHolder.rfqs = [
      makeRfq({
        rfqId: "rfq-confirm",
        state: "CLIENT_CONFIRMATION",
        clientQuotedPrice: 100.12,
      }),
    ];
    confirmRfqMock.mockReturnValue({ unwrap: () => Promise.resolve() });
    rejectRfqMock.mockReturnValue({ unwrap: () => Promise.resolve() });

    render(<ClientRfqPanel />);

    await screen.findByText("rfq-confirm");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(confirmRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({ rfqId: "rfq-confirm" })
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(rejectRfqMock).toHaveBeenCalledWith(
        expect.objectContaining({ rfqId: "rfq-confirm" })
      );
    });
  });
});
