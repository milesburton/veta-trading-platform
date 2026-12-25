import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { nextExercise } from "@veta/frontend/components/rates-book/RatesPostTrade.tsx";
import { RatesBookPanel } from "@veta/frontend/components/RatesBookPanel";
import type { RatesPositions, RatesQuote, RatesTrade } from "@veta/frontend/types/ratesBook.ts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const price = vi.fn();
const book = vi.fn();
const cancel = vi.fn();
let trades: RatesTrade[] = [];
let positions: RatesPositions | undefined;
let listError: unknown = null;
const affirm = vi.fn();
const runLifecycle = vi.fn();
let user: { role: string } | null = { role: "trader" };
let confirmationText = "";

vi.mock("../../store/ratesBookApi.ts", () => ({
  useGetRatesCatalogueQuery: () => ({ data: undefined }),
  usePriceRatesProductMutation: () => [price, { isLoading: false, error: null }],
  useBookRatesTradeMutation: () => [book, { isLoading: false, error: null }],
  useListRatesTradesQuery: () => ({ data: trades, error: listError }),
  useGetRatesPositionsQuery: () => ({ data: positions, error: null }),
  useCancelRatesTradeMutation: () => [cancel],
  useGetRatesConfirmationQuery: (tradeId: string) => ({
    data: { tradeId, confirmation: null, text: confirmationText },
    error: null,
  }),
  useAffirmRatesConfirmationMutation: () => [affirm, { isLoading: false }],
  useRunRatesLifecycleMutation: () => [runLifecycle, { isLoading: false, error: null }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (select: (s: unknown) => unknown) => select({ auth: { user } }),
}));

const HEDGE_SWAP: RatesTrade["product"] = {
  type: "irs",
  index: "SOFR",
  swap: {
    startYears: 1,
    tenorYears: 5,
    fixedRate: 0.04453,
    direction: "receive-fixed",
    notional: 69_290_000,
  },
};

const QUOTE: RatesQuote = {
  description: "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
  side: "buy",
  mark: {
    pv: 2_472_142,
    premium: 247.21,
    premiumUnit: "bp",
    delta: 31_500,
    dv01: 31_900,
    vega: 63_925,
    theta: -336,
    matured: false,
  },
  hedge: {
    product: HEDGE_SWAP,
    description: "USD SOFR 1y×5y OIS, receive fixed 4.453%, 69.29m",
  },
};

const TRADE: RatesTrade = {
  tradeId: "RT1",
  state: "LIVE",
  product: HEDGE_SWAP,
  side: "buy",
  description: QUOTE.description,
  counterparty: "Street",
  book: "RATES-VOL",
  traderId: "u-1",
  bookedAt: Date.UTC(2026, 11, 24, 10),
  bookedPv: 2_472_142,
  premium: 247.21,
  premiumUnit: "bp",
  ts: 0,
};

const YEAR = 365 * 24 * 3_600_000;

const ok = <T,>(v: T) => ({ unwrap: () => Promise.resolve(v) });

beforeEach(() => {
  price.mockReset().mockReturnValue(ok(QUOTE));
  book.mockReset().mockReturnValue(ok({ trades: [TRADE, { ...TRADE, tradeId: "RT2" }] }));
  cancel.mockReset();
  affirm.mockReset();
  runLifecycle.mockReset().mockReturnValue(
    ok({
      asOf: 0,
      exercised: ["RT1"],
      expired: [],
      matured: [],
      settled: [],
      resubmitted: [],
      booked: ["RT3"],
      held: [],
    })
  );
  user = { role: "trader" };
  confirmationText = "";
  trades = [];
  positions = undefined;
  listError = null;
});

describe("RatesBookPanel ticket", () => {
  it("prices a payer swaption and shows the mark and hedge", async () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    await waitFor(() => expect(screen.getByTestId("rates-quote")).toBeTruthy());
    expect(screen.getByText(QUOTE.description)).toBeTruthy();
    expect(screen.getByText("247.21bp")).toBeTruthy();
    expect(screen.getByTestId("rates-hedge-suggestion").textContent).toContain("receive fixed");
    const body = price.mock.calls[0][0];
    expect(body.product).toEqual({
      type: "option",
      index: "SOFR",
      settlement: "physical",
      option: {
        instrument: "swaption",
        side: "payer",
        expiryYears: 1,
        tenorYears: 5,
        strike: 0.04,
        vol: 0.2,
        notional: 100_000_000,
      },
    });
  });

  it("books a receive-fixed SONIA swap with counterparty, book and hedge flag", async () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-kind-irs"));
    fireEvent.click(screen.getByTestId("rates-index-SONIA"));
    fireEvent.click(screen.getByTestId("rates-flavour-receive-fixed"));
    expect(screen.queryByTestId("rates-side-buy")).toBeNull();
    fireEvent.change(screen.getByTestId("rates-tenor"), { target: { value: "10" } });
    fireEvent.change(screen.getByTestId("rates-counterparty"), { target: { value: " Acme " } });
    fireEvent.change(screen.getByTestId("rates-book-select"), { target: { value: "RATES-SWAPS" } });
    fireEvent.click(screen.getByTestId("rates-hedge"));
    fireEvent.click(screen.getByTestId("rates-book-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("rates-booked").textContent).toBe("Booked RT1 + RT2")
    );
    expect(book.mock.calls[0][0]).toEqual({
      product: {
        type: "irs",
        index: "SONIA",
        swap: {
          startYears: 0,
          tenorYears: 10,
          fixedRate: 0.04,
          direction: "receive-fixed",
          notional: 100_000_000,
        },
      },
      side: "buy",
      counterparty: "Acme",
      book: "RATES-SWAPS",
      deltaHedge: true,
    });
  });

  it("books a semi-annual Bermudan swaption; other products have no exercise choice", async () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-exercise-bermudan-semi"));
    fireEvent.change(screen.getByTestId("rates-expiry"), { target: { value: "2" } });
    fireEvent.change(screen.getByTestId("rates-tenor"), { target: { value: "8" } });
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    await waitFor(() => expect(price).toHaveBeenCalled());
    expect(price.mock.calls[0][0].product.option).toMatchObject({
      instrument: "swaption",
      expiryYears: 2,
      tenorYears: 8,
      exercise: "bermudan",
      exerciseEveryYears: 0.5,
    });
    fireEvent.click(screen.getByTestId("rates-kind-cap"));
    expect(screen.queryByTestId("rates-exercise-european")).toBeNull();
  });

  it("builds caps, bond options and strategies from their own fields", async () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-kind-cap"));
    fireEvent.click(screen.getByTestId("rates-side-sell"));
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    fireEvent.click(screen.getByTestId("rates-kind-bond-option"));
    fireEvent.click(screen.getByTestId("rates-flavour-put"));
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    fireEvent.click(screen.getByTestId("rates-kind-strategy"));
    fireEvent.click(screen.getByTestId("rates-flavour-capfloor"));
    fireEvent.change(screen.getByTestId("rates-strategy"), { target: { value: "collar" } });
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    await waitFor(() => expect(price).toHaveBeenCalledTimes(3));
    const [cap, bond, strategy] = price.mock.calls.map((c) => c[0]);
    expect(cap.side).toBe("sell");
    expect(cap.product.option).toMatchObject({ instrument: "cap", strike: 0.045, vol: 0.25 });
    expect(cap.product.option.expiryYears).toBeUndefined();
    expect(bond.product.option).toMatchObject({
      instrument: "bond-option",
      side: "put",
      strike: 99,
      couponRate: 0.045,
      tenorYears: 9,
    });
    expect(strategy.product).toMatchObject({
      type: "strategy",
      strategy: { family: "capfloor", strategy: "collar" },
    });
  });

  it("shows the service error", async () => {
    price.mockReturnValue({ unwrap: () => Promise.reject(new Error("x")) });
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-preview-btn"));
    await waitFor(() => expect(price).toHaveBeenCalled());
    expect(screen.queryByTestId("rates-quote")).toBeNull();
  });
});

describe("RatesBookPanel blotter and positions", () => {
  it("lists trades and cancels a live one", () => {
    trades = [TRADE, { ...TRADE, tradeId: "RT2", state: "CANCELLED", hedgeFor: "RT1" }];
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-blotter"));
    expect(screen.getByTestId("rates-trade-RT2").textContent).toContain("hedge for RT1");
    expect(screen.queryByTestId("rates-cancel-RT2")).toBeNull();
    fireEvent.click(screen.getByTestId("rates-cancel-RT1"));
    expect(cancel).toHaveBeenCalledWith("RT1");
  });

  it("says when the blotter is empty or failing", () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-blotter"));
    expect(screen.getByText("No rates trades booked yet.")).toBeTruthy();
  });

  it("shows the service error on the blotter", () => {
    listError = { data: { error: "forbidden" } };
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-blotter"));
    expect(screen.getByText("Error: forbidden")).toBeTruthy();
  });

  it("shows risk by book, the total and each trade", () => {
    const risk = { pv: 2_426_635, pnl: -45_506, delta: 1_460, dv01: 41, vega: 61_271, theta: -313 };
    positions = {
      rows: [
        {
          ...risk,
          tradeId: "RT1",
          description: QUOTE.description,
          book: "RATES-VOL",
          counterparty: "Street",
          side: "buy",
          bookedAt: 0,
          bookedPv: 2_472_142,
          matured: false,
        },
      ],
      totals: risk,
      byBook: [{ ...risk, book: "RATES-VOL", trades: 1 }],
      markedAt: Date.UTC(2026, 11, 24, 10),
    };
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-positions"));
    expect(screen.getByTestId("rates-totals").textContent).toContain("-45,506");
    expect(screen.getByText(QUOTE.description)).toBeTruthy();
  });

  it("waits for positions, then says when there are none", () => {
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-positions"));
    expect(screen.getByText("Loading positions…")).toBeTruthy();
  });
});

describe("RatesBookPanel post-trade", () => {
  const TICKET_OPTION: RatesTrade = {
    ...TRADE,
    confirmation: { status: "issued", issuedAt: 0 },
    settlements: [
      {
        id: "RT1-PREM",
        kind: "premium",
        amount: -2_472_142,
        currency: "USD",
        payDate: "2026-12-29",
        status: "pending",
      },
    ],
    events: [{ at: Date.UTC(2026, 11, 24, 10), type: "booked", detail: "booked on the ticket" }],
  };
  const CLEARED_SWAP: RatesTrade = {
    ...TRADE,
    tradeId: "RT2",
    confirmation: { status: "affirmed", issuedAt: 0, affirmedAt: 0, affirmedBy: "electronic" },
    clearing: {
      status: "cleared",
      ccp: "VETA-CCP",
      submittedAt: 0,
      ccpTradeId: "CCP-S00000001",
      initialMargin: 1_595_000,
    },
    settlements: [],
  };

  it("sums what needs attention and lists each trade's post-trade state", () => {
    trades = [TICKET_OPTION, CLEARED_SWAP];
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    const summary = screen.getByTestId("rates-post-trade-summary").textContent;
    expect(summary).toContain("To affirm1");
    expect(summary).toContain("1,595,000");
    expect(summary).toContain("Payments due1");
    expect(screen.getByTestId("rates-pt-RT1").textContent).toContain(
      "USD -2,472,142 on 2026-12-29"
    );
    expect(screen.getByTestId("rates-pt-RT2").textContent).toContain("cleared");
    expect(screen.queryByTestId("rates-lifecycle")).toBeNull();
  });

  it("shows the confirmation and events of a selected trade and affirms it", () => {
    trades = [TICKET_OPTION];
    confirmationText = "Trade reference   RT1";
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    fireEvent.click(screen.getByTestId("rates-pt-RT1"));
    expect(screen.getByTestId("rates-confirmation-text").textContent).toBe(confirmationText);
    expect(screen.getByTestId("rates-events").textContent).toContain("booked on the ticket");
    fireEvent.click(screen.getByTestId("rates-affirm"));
    expect(affirm).toHaveBeenCalledWith("RT1");
  });

  it("hides Affirm from viewers and for affirmed trades", () => {
    trades = [TICKET_OPTION, CLEARED_SWAP];
    user = { role: "viewer" };
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    fireEvent.click(screen.getByTestId("rates-pt-RT1"));
    expect(screen.queryByTestId("rates-affirm")).toBeNull();
    fireEvent.click(screen.getByTestId("rates-pt-RT2"));
    expect(screen.getByTestId("rates-pt-detail").textContent).toContain("RT2");
  });

  it("lets an admin run the lifecycle as of a date", async () => {
    user = { role: "admin" };
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    fireEvent.change(screen.getByTestId("rates-lifecycle-date"), {
      target: { value: "2027-12-24" },
    });
    fireEvent.click(screen.getByTestId("rates-lifecycle-run"));
    await waitFor(() =>
      expect(screen.getByTestId("rates-lifecycle-result").textContent).toBe(
        "exercised RT1 · booked RT3"
      )
    );
    expect(runLifecycle).toHaveBeenCalledWith({ asOf: "2027-12-24" });
    expect(screen.getByText("No rates trades booked yet.")).toBeTruthy();
  });

  it("shows a live Bermudan's next exercise date, past any it was held on", () => {
    const bermudan: RatesTrade = {
      ...TRADE,
      tradeId: "RT9",
      bookedAt: Date.UTC(2026, 11, 25),
      product: {
        type: "option",
        index: "SOFR",
        option: {
          instrument: "swaption",
          side: "payer",
          expiryYears: 2,
          tenorYears: 8,
          strike: 0.04,
          vol: 0.2,
          exercise: "bermudan",
        },
      },
    };
    const heldOnce = { ...bermudan, exerciseCheckedThrough: Date.UTC(2026, 11, 25) + 2 * YEAR };
    expect(nextExercise(bermudan)).toBe("2028-12-24");
    expect(nextExercise(heldOnce)).toBe("2029-12-24");
    expect(nextExercise({ ...bermudan, state: "EXERCISED" })).toBeUndefined();
    expect(nextExercise(TRADE)).toBeUndefined();
    trades = [heldOnce];
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    expect(screen.getByTestId("rates-pt-RT9").textContent).toContain("next exercise 2029-12-24");
  });

  it("shows the service error", () => {
    listError = { data: { error: "forbidden" } };
    render(<RatesBookPanel />);
    fireEvent.click(screen.getByTestId("rates-view-post-trade"));
    expect(screen.getByText("Error: forbidden")).toBeTruthy();
  });
});
