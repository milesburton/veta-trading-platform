import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RateOptionPricingPanel } from "@veta/frontend/components/RateOptionPricingPanel";
import type { RateOptionStrategyResponse } from "@veta/frontend/types/analytics.ts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const price = vi.fn();
let mutationState: { isLoading: boolean; error: unknown } = { isLoading: false, error: null };

vi.mock("../../store/analyticsApi.ts", () => ({
  useGetRateOptionMutation: () => [vi.fn(), { isLoading: false, error: null }],
  useGetRateOptionStrategyMutation: () => [price, mutationState],
}));

const GREEKS = { delta: 40, gamma: 32, vega: 12_700, theta: -350, dv01: 30 };

const STRADDLE: RateOptionStrategyResponse = {
  family: "swaption",
  strategy: "straddle",
  label: "Straddle",
  forward: 0.04403,
  notional: 10_000_000,
  legs: [
    {
      kind: "up",
      instrument: "swaption",
      side: "payer",
      strike: 0.04,
      quantity: 1,
      vol: 0.2,
      premium: 247.21,
      price: 247_214,
      pv: 247_214,
      greeks: GREEKS,
    },
    {
      kind: "down",
      instrument: "swaption",
      side: "receiver",
      strike: 0.04,
      quantity: 1,
      vol: 0.2,
      premium: 65.4,
      price: 65_400,
      pv: 65_400,
      greeks: GREEKS,
    },
  ],
  price: 312_614,
  premium: 312.61,
  premiumUnit: "bp",
  volType: "lognormal",
  vegaUnit: "vol-point",
  greeks: GREEKS,
  payoff: [
    { forward: 0.02, pnl: 600_000 },
    { forward: 0.04, pnl: -312_614 },
    { forward: 0.06, pnl: 600_000 },
  ],
  breakevens: [0.0331, 0.0469],
  maxProfit: null,
  maxLoss: 312_614,
  computedAt: Date.now(),
};

const resolve = (r: RateOptionStrategyResponse) => ({ unwrap: () => Promise.resolve(r) });

function openStrategies() {
  render(<RateOptionPricingPanel />);
  fireEvent.click(screen.getByTestId("rate-option-mode-strategy"));
}

describe("RateOptionStrategyBuilder", () => {
  beforeEach(() => {
    price.mockReset();
    mutationState = { isLoading: false, error: null };
    price.mockReturnValue(resolve(STRADDLE));
  });

  it("starts on single options and switches to the strategy builder", () => {
    render(<RateOptionPricingPanel />);
    expect(screen.getByTestId("rate-option-price-btn")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rate-option-mode-strategy"));
    expect(screen.getByTestId("rate-strategy-builder")).toBeInTheDocument();
    expect(screen.queryByTestId("rate-option-price-btn")).not.toBeInTheDocument();
  });

  it("prices a swaption straddle, sending rates and width as decimals", async () => {
    openStrategies();
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    await waitFor(() => expect(screen.getByTestId("rate-strategy-result")).toBeInTheDocument());
    expect(price).toHaveBeenCalledWith({
      family: "swaption",
      strategy: "straddle",
      expiryYears: 1,
      tenorYears: 5,
      strike: 0.04,
      width: 0.005,
      vol: 0.2,
      notional: 10_000_000,
    });
    expect(screen.getByText("312.61")).toBeInTheDocument();
    expect(screen.getByText("Net premium · debit")).toBeInTheDocument();
    expect(screen.getByTestId("strategy-legs")).toHaveTextContent("Long 1Payer 4.000%");
    expect(screen.getByTestId("strategy-legs")).toHaveTextContent("Long 1Receiver 4.000%");
    expect(screen.getByTestId("strategy-max-profit")).toHaveTextContent("Unlimited");
    expect(screen.getByTestId("strategy-max-loss")).toHaveTextContent("$312,614");
    expect(screen.getByTestId("strategy-breakevens")).toHaveTextContent("3.310%, 4.690%");
    expect(screen.getByTestId("strategy-payoff")).toBeInTheDocument();
  });

  it("labels strategies for the chosen family", () => {
    openStrategies();
    fireEvent.click(screen.getByTestId("family-capfloor"));
    const select = screen.getByTestId("strategy-select");
    expect(select).toHaveTextContent("Collar (long cap, short floor)");
    expect(select).toHaveTextContent("Cap spread");
    fireEvent.click(screen.getByTestId("family-bond"));
    expect(select).toHaveTextContent("Bear put spread");
  });

  it("prices a bond collar in price points with a coupon", () => {
    openStrategies();
    fireEvent.click(screen.getByTestId("family-bond"));
    fireEvent.change(screen.getByTestId("strategy-select"), { target: { value: "collar" } });
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    expect(price).toHaveBeenCalledWith(
      expect.objectContaining({
        family: "bond",
        strategy: "collar",
        strike: 100,
        width: 2,
        vol: 0.06,
        couponRate: 0.045,
      })
    );
  });

  it("leaves expiry out for caps and floors", () => {
    openStrategies();
    fireEvent.click(screen.getByTestId("family-capfloor"));
    expect(screen.queryByTestId("rs-expiry")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    expect(price.mock.calls[0]?.[0]).not.toHaveProperty("expiryYears");
  });

  it("copies priced legs into custom legs and sends them", async () => {
    openStrategies();
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("rate-strategy-customise-btn")).toBeInTheDocument()
    );
    fireEvent.click(screen.getByTestId("rate-strategy-customise-btn"));
    expect(screen.getByTestId("custom-legs")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Leg 2 quantity (negative = short)"), {
      target: { value: "-2" },
    });
    fireEvent.click(screen.getByTestId("add-leg"));
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    const sent = price.mock.calls.at(-1)?.[0];
    expect(sent.strategy).toBe("custom");
    expect(sent).not.toHaveProperty("width");
    expect(sent.legs).toEqual([
      { kind: "up", strike: 0.04, quantity: 1 },
      { kind: "down", strike: 0.04, quantity: -2 },
      { kind: "up", strike: 0.04, quantity: 1 },
    ]);
  });

  it("seeds one leg when custom is picked from the list, and legs can be removed", () => {
    openStrategies();
    fireEvent.change(screen.getByTestId("strategy-select"), { target: { value: "custom" } });
    expect(screen.getByTestId("custom-leg-0")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Remove leg"));
    expect(screen.queryByTestId("custom-leg-0")).not.toBeInTheDocument();
  });

  it("shows the service's error message", () => {
    mutationState = {
      isLoading: false,
      error: { data: { error: "leg 1: strike must be a positive number" } },
    };
    openStrategies();
    expect(screen.getByRole("alert")).toHaveTextContent("leg 1: strike must be a positive number");
  });

  it("shows a credit when the strategy pays out premium", async () => {
    price.mockReturnValue(resolve({ ...STRADDLE, price: -5_000, premium: -5, maxProfit: 5_000 }));
    openStrategies();
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    await waitFor(() => expect(screen.getByText("Net premium · credit")).toBeInTheDocument());
    expect(screen.getByTestId("strategy-max-profit")).toHaveTextContent("$5,000");
  });

  it("sends the smile with a strategy and shows each leg's vol and the smile", async () => {
    price.mockReturnValue(
      resolve({
        ...STRADDLE,
        legs: STRADDLE.legs.map((leg, i) => ({ ...leg, vol: i === 0 ? 0.195 : 0.2215 })),
        smileCurve: [
          { strike: 0.022, vol: 0.27 },
          { strike: 0.044, vol: 0.2 },
        ],
      })
    );
    openStrategies();
    fireEvent.click(screen.getByTestId("rs-smile-toggle"));
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    await waitFor(() => expect(screen.getByTestId("smile-chart")).toBeInTheDocument());
    expect(price.mock.calls[0]?.[0].smile).toEqual({ beta: 0.5, rho: -0.25, nu: 0.45 });
    expect(screen.getByTestId("strategy-legs")).toHaveTextContent("19.50%");
    expect(screen.getByTestId("strategy-legs")).toHaveTextContent("22.15%");
  });

  it("sends a normal vol with a strategy and shows leg vols in bp", async () => {
    price.mockReturnValue(
      resolve({
        ...STRADDLE,
        volType: "normal",
        vegaUnit: "bp",
        legs: STRADDLE.legs.map((leg) => ({ ...leg, vol: 0.0085 })),
      })
    );
    openStrategies();
    fireEvent.click(screen.getByTestId("rs-voltype-normal"));
    fireEvent.click(screen.getByTestId("rate-strategy-price-btn"));
    await waitFor(() => expect(screen.getByTestId("strategy-legs")).toHaveTextContent("85.0bp"));
    expect(price.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ vol: 0.0085, volType: "normal" })
    );
    expect(screen.getByText("ν Vega (per 1bp vol)")).toBeInTheDocument();
  });
});
