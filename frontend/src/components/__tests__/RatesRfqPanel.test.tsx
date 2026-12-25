import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RatesRfqPanel } from "@veta/frontend/components/RatesRfqPanel";
import type { DealerQuote, RatesDealer, RatesRfq } from "@veta/frontend/types/ratesRfq.ts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const send = vi.fn();
const act = vi.fn();
let rfqs: RatesRfq[] = [];
let user = { id: "alice", role: "trader" };

vi.mock("../../store/ratesBookApi.ts", () => ({
  useGetRatesCatalogueQuery: () => ({ data: undefined }),
}));

vi.mock("../../store/ratesRfqApi.ts", () => ({
  useListRatesDealersQuery: () => ({ data: DEALERS }),
  useListRatesRfqsQuery: () => ({ data: rfqs }),
  useSendRatesRfqMutation: () => [send, { isLoading: false, error: null }],
  useActOnRatesRfqMutation: () => [act, { isLoading: false, error: null }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (select: (s: unknown) => unknown) => select({ auth: { user } }),
}));

const DEALERS: RatesDealer[] = [
  { id: "NBM", name: "Northbridge Markets", width: 0.8, responseRate: 0.97, lastLookRate: 0.02 },
  { id: "CWY", name: "Calder & Wynn", width: 1, responseRate: 0.95, lastLookRate: 0.03 },
  { id: "MRD", name: "Meridian Rates", width: 0.9, responseRate: 0.92, lastLookRate: 0.04 },
  { id: "FNW", name: "Fenwick Capital", width: 1.4, responseRate: 0.85, lastLookRate: 0.08 },
  { id: "VETA", name: "VETA Rates Desk", width: 1, responseRate: 1, lastLookRate: 0, human: true },
];

const quote = (dealerId: string, dealerName: string, bid: number, offer: number): DealerQuote => ({
  dealerId,
  dealerName,
  human: dealerId === "VETA",
  status: "QUOTED",
  bid,
  offer,
  quotedAt: 1,
});

const RFQ: RatesRfq = {
  rfqId: "RR1",
  state: "QUOTING",
  product: {
    type: "option",
    index: "SOFR",
    option: {
      instrument: "swaption",
      side: "payer",
      expiryYears: 1,
      tenorYears: 5,
      strike: 0.04,
      vol: 0.2,
      notional: 100_000_000,
    },
  },
  description: "USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
  basis: "premium",
  unit: "bp",
  requesterId: "alice",
  requesterRole: "trader",
  deltaHedge: false,
  createdAt: 0,
  expiresAt: Date.now() + 30_000,
  mid: 247.21,
  width: 7.4,
  quotes: [
    quote("NBM", "Northbridge Markets", 244.3, 250.2),
    quote("CWY", "Calder & Wynn", 243.6, 251.0),
    {
      ...quote("FNW", "Fenwick Capital", 0, 0),
      status: "DECLINED",
      bid: undefined,
      offer: undefined,
    },
  ],
  events: [{ at: 0, kind: "SENT", detail: "RFQ sent to 3 dealer(s)" }],
  ts: 0,
};

const ok = <T,>(v: T) => ({ unwrap: () => Promise.resolve(v) });

beforeEach(() => {
  send.mockReset().mockReturnValue(ok(RFQ));
  act.mockReset();
  rfqs = [];
  user = { id: "alice", role: "trader" };
});

describe("RatesRfqPanel request", () => {
  it("sends the product, basis and panel, then shows the RFQ", async () => {
    render(<RatesRfqPanel />);
    expect(screen.queryByTestId("rfq-dealer-VETA")).toBeNull();
    fireEvent.click(screen.getByTestId("rfq-dealer-FNW"));
    fireEvent.click(screen.getByTestId("rfq-dealer-MRD"));
    fireEvent.click(screen.getByTestId("rfq-basis-normal-vol"));
    fireEvent.click(screen.getByTestId("rfq-side-buy"));
    fireEvent.click(screen.getByTestId("rfq-hedge"));
    rfqs = [RFQ];
    fireEvent.click(screen.getByTestId("rfq-send-btn"));
    await waitFor(() => expect(screen.getByTestId("rfq-detail")).toBeTruthy());
    const body = send.mock.calls[0][0];
    expect(body).toMatchObject({
      basis: "normal-vol",
      side: "buy",
      panel: ["NBM", "CWY", "FNW"],
      ttlSeconds: 45,
      deltaHedge: true,
    });
    expect(body.product.option.instrument).toBe("swaption");
  });

  it("offers only the bases a product allows and caps the panel at five", () => {
    user = { id: "c-1", role: "external-client" };
    render(<RatesRfqPanel />);
    expect(screen.queryByTestId("rfq-view-desk")).toBeNull();
    expect(screen.queryByTestId("rfq-hedge")).toBeNull();
    fireEvent.click(screen.getByTestId("rates-kind-irs"));
    expect(screen.getByTestId("rfq-basis-rate")).toBeTruthy();
    expect(screen.queryByTestId("rfq-basis-premium")).toBeNull();
    fireEvent.click(screen.getByTestId("rfq-dealer-FNW"));
    fireEvent.click(screen.getByTestId("rfq-dealer-VETA"));
    expect(screen.getByTestId("rfq-dealer-VETA").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("rfq-send-btn").textContent).toContain("5 dealers");
  });
});

describe("RatesRfqPanel Bermudans", () => {
  it("asks for a Bermudan on premium only, with its exercise terms", async () => {
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-basis-black-vol"));
    fireEvent.click(screen.getByTestId("rates-exercise-bermudan-annual"));
    expect(screen.getByText("Non-call (yrs)")).toBeTruthy();
    expect(screen.queryByTestId("rfq-basis-black-vol")).toBeNull();
    expect(screen.getByTestId("rfq-basis-premium")).toBeTruthy();
    fireEvent.click(screen.getByTestId("rfq-send-btn"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    const body = send.mock.calls[0][0];
    expect(body.basis).toBe("premium");
    expect(body.product.option).toMatchObject({ exercise: "bermudan", exerciseEveryYears: 1 });
  });
});

describe("RatesRfqPanel live quotes", () => {
  const open = () => {
    rfqs = [RFQ];
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-mine"));
  };

  it("lists quotes, marks the best, and lifts or hits", () => {
    open();
    expect(screen.getByTestId("rfq-quote-NBM").textContent).toContain("250.20");
    expect(screen.getByTestId("rfq-quote-FNW").textContent).toContain("Declined");
    fireEvent.click(screen.getByTestId("rfq-lift-NBM"));
    expect(act).toHaveBeenCalledWith({
      rfqId: "RR1",
      action: "execute",
      body: { dealerId: "NBM", side: "buy" },
    });
    fireEvent.click(screen.getByTestId("rfq-hit-CWY"));
    expect(act.mock.calls[1][0].body).toEqual({ dealerId: "CWY", side: "sell" });
    expect((screen.getByTestId("rfq-hit-FNW") as HTMLButtonElement).disabled).toBe(true);
  });

  it("counters and passes", () => {
    open();
    fireEvent.change(screen.getByTestId("rfq-counter-level"), { target: { value: "248" } });
    fireEvent.click(screen.getByTestId("rfq-counter-btn"));
    expect(act.mock.calls[0][0]).toEqual({
      rfqId: "RR1",
      action: "counter",
      body: { dealerId: "NBM", side: "buy", level: 248 },
    });
    fireEvent.click(screen.getByTestId("rfq-pass-btn"));
    expect(act.mock.calls[1][0]).toEqual({ rfqId: "RR1", action: "pass" });
  });

  it("a one-sided RFQ only trades that side; a fill shows the cover and trades", () => {
    rfqs = [
      {
        ...RFQ,
        side: "buy",
        state: "EXECUTED",
        quotes: [
          { ...RFQ.quotes[0], status: "DONE" },
          { ...RFQ.quotes[1], status: "DONE_AWAY" },
        ],
        fill: {
          dealerId: "NBM",
          dealerName: "Northbridge Markets",
          side: "buy",
          level: 250.2,
          at: 2,
          tradeIds: ["RT1", "RT2"],
        },
        cover: 251,
      },
    ];
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-mine"));
    expect(screen.queryByTestId("rfq-hit-NBM")).toBeNull();
    expect(screen.getByTestId("rfq-state").textContent).toBe("EXECUTED");
    expect(screen.getByTestId("rfq-fill").textContent).toContain(
      "Bought from Northbridge Markets at 250.20 bp"
    );
    expect(screen.getByTestId("rfq-fill").textContent).toContain("Cover 251.00 · booked RT1 + RT2");
    expect(screen.queryByTestId("rfq-counter")).toBeNull();
  });

  it("says when there are no RFQs", () => {
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-mine"));
    expect(screen.getByTestId("rfq-none")).toBeTruthy();
  });
});

describe("RatesRfqPanel desk", () => {
  const CLIENT_RFQ: RatesRfq = {
    ...RFQ,
    rfqId: "RR2",
    requesterId: "c-1",
    requesterRole: "external-client",
    quotes: [
      {
        ...quote("VETA", "VETA Rates Desk", 0, 0),
        status: "PENDING",
        bid: undefined,
        offer: undefined,
      },
    ],
  };

  it("quotes a client RFQ around the mid, or declines it", () => {
    rfqs = [CLIENT_RFQ, RFQ];
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-desk"));
    expect(screen.queryByTestId("desk-rfq-RR1")).toBeNull();
    fireEvent.change(screen.getByTestId("desk-bid-RR2"), { target: { value: "245" } });
    fireEvent.click(screen.getByTestId("desk-quote-RR2"));
    expect(act.mock.calls[0][0]).toEqual({
      rfqId: "RR2",
      action: "desk-quote",
      body: { bid: 245, offer: 250.91, hedge: true },
    });
    fireEvent.click(screen.getByTestId("desk-decline-RR2"));
    expect(act.mock.calls[1][0]).toEqual({ rfqId: "RR2", action: "desk-decline" });
  });

  it("answers a client counter", () => {
    rfqs = [
      {
        ...CLIENT_RFQ,
        quotes: [
          {
            ...quote("VETA", "VETA Rates Desk", 245, 251),
            status: "COUNTERED",
            counter: { side: "buy", level: 248, at: 1 },
          },
        ],
      },
    ];
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-desk"));
    expect(screen.getByTestId("desk-counter-RR2").textContent).toContain("buy at 248.00 bp");
    fireEvent.click(screen.getByTestId("desk-accept-RR2"));
    expect(act.mock.calls[0][0]).toEqual({
      rfqId: "RR2",
      action: "desk-counter",
      body: { accept: true },
    });
  });

  it("shows when the desk has nothing to quote", () => {
    render(<RatesRfqPanel />);
    fireEvent.click(screen.getByTestId("rfq-view-desk"));
    expect(screen.getByTestId("desk-none")).toBeTruthy();
  });
});
