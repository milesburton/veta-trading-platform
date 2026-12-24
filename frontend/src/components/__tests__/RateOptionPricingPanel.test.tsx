import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RateOptionPricingPanel } from "@veta/frontend/components/RateOptionPricingPanel";
import type { RateOptionResponse } from "@veta/frontend/types/analytics.ts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const price = vi.fn();
let mutationState: { isLoading: boolean; error: unknown } = { isLoading: false, error: null };

vi.mock("../../store/analyticsApi.ts", () => ({
  useGetRateOptionMutation: () => [price, mutationState],
  useGetRateOptionStrategyMutation: () => [vi.fn(), { isLoading: false, error: null }],
}));

const SWAPTION: RateOptionResponse = {
  instrument: "swaption",
  side: "payer",
  expiryYears: 1,
  tenorYears: 5,
  strike: 0.04,
  vol: 0.2,
  notional: 10_000_000,
  forward: 0.04403,
  annuity: 4.5123,
  price: 247_214,
  premium: 247.21,
  premiumUnit: "bp",
  volType: "lognormal",
  vegaUnit: "vol-point",
  strikeVol: 0.2,
  greeks: { delta: 3097, gamma: 16, vega: 6392, theta: -175, dv01: 3073 },
  computedAt: Date.now(),
};

const CAP: RateOptionResponse = {
  ...SWAPTION,
  instrument: "cap",
  side: "call",
  expiryYears: 0,
  forward: 0.04204,
  caplets: [
    { resetYears: 0.25, payYears: 0.5, forward: 0.0335, vol: 0.25, price: 1200 },
    { resetYears: 0.5, payYears: 0.75, forward: 0.0349, vol: 0.25, price: 2400 },
  ],
};

const resolve = (r: RateOptionResponse) => ({ unwrap: () => Promise.resolve(r) });

describe("RateOptionPricingPanel", () => {
  beforeEach(() => {
    price.mockReset();
    mutationState = { isLoading: false, error: null };
    price.mockReturnValue(resolve(SWAPTION));
  });

  it("prices a payer swaption, sending rates as decimals", async () => {
    render(<RateOptionPricingPanel />);
    expect(screen.getByTestId("rate-option-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));

    await waitFor(() => expect(screen.getByTestId("rate-option-result")).toBeInTheDocument());
    expect(price).toHaveBeenCalledWith({
      instrument: "swaption",
      side: "payer",
      expiryYears: 1,
      tenorYears: 5,
      strike: 0.04,
      vol: 0.2,
      notional: 10_000_000,
    });
    expect(screen.getByText("247.21")).toBeInTheDocument();
    expect(screen.getByText("4.403%")).toBeInTheDocument();
    expect(screen.getByText("$247,214")).toBeInTheDocument();
    expect(screen.getByText("-$175")).toBeInTheDocument();
  });

  it("switches to receiver", async () => {
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("side-receiver"));
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    await waitFor(() => expect(price).toHaveBeenCalled());
    expect(price.mock.calls[0]?.[0]).toMatchObject({ side: "receiver" });
  });

  it("prices a cap without an expiry and lists its caplets", async () => {
    price.mockReturnValue(resolve(CAP));
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("instrument-cap"));
    expect(screen.queryByTestId("ro-expiry")).not.toBeInTheDocument();
    expect(screen.queryByTestId("side-payer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));

    await waitFor(() => expect(screen.getByTestId("caplet-table")).toBeInTheDocument());
    const sent = price.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ instrument: "cap", side: "call", strike: 0.04, vol: 0.25 });
    expect(sent).not.toHaveProperty("expiryYears");
    expect(screen.getByText("Caplets (2)")).toBeInTheDocument();
  });

  it("prices a bond option in price terms with a coupon", async () => {
    price.mockReturnValue(
      resolve({
        ...SWAPTION,
        instrument: "bond-option",
        side: "put",
        forward: 100.0416,
        premium: 2.33,
        premiumUnit: "per100",
      })
    );
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("instrument-bond-option"));
    fireEvent.click(screen.getByTestId("side-put"));
    fireEvent.change(screen.getByTestId("ro-coupon"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));

    await waitFor(() => expect(screen.getByText("per 100")).toBeInTheDocument());
    expect(price.mock.calls[0]?.[0]).toMatchObject({
      instrument: "bond-option",
      side: "put",
      strike: 100,
      vol: 0.06,
      tenorYears: 10,
      couponRate: 0.05,
    });
    expect(screen.getByText("100.042")).toBeInTheDocument();
  });

  it("sets the strike to the forward", async () => {
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    await waitFor(() => expect(screen.getByTestId("rate-option-atm-btn")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("rate-option-atm-btn"));
    expect(screen.getByTestId("ro-strike")).toHaveValue(4.403);
  });

  it("shows the service's error message", () => {
    mutationState = {
      isLoading: false,
      error: { status: 400, data: { error: "vol must be a positive number" } },
    };
    render(<RateOptionPricingPanel />);
    expect(screen.getByRole("alert")).toHaveTextContent("vol must be a positive number");
  });

  it("sends a SABR smile when switched on, and shows the vol at strike and the smile", async () => {
    price.mockReturnValue(
      resolve({
        ...SWAPTION,
        strikeVol: 0.2135,
        smile: { beta: 0.5, rho: -0.25, nu: 0.45 },
        smileCurve: [
          { strike: 0.022, vol: 0.27 },
          { strike: 0.044, vol: 0.2 },
          { strike: 0.066, vol: 0.19 },
        ],
      })
    );
    render(<RateOptionPricingPanel />);
    expect(screen.queryByTestId("ro-smile-rho")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("ro-smile-toggle"));
    expect(screen.getByText("ATM vol %")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("ro-smile-nu"), { target: { value: "0.6" } });
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    await waitFor(() => expect(screen.getByTestId("smile-chart")).toBeInTheDocument());
    expect(price).toHaveBeenCalledWith(
      expect.objectContaining({ vol: 0.2, smile: { beta: 0.5, rho: -0.25, nu: 0.6 } })
    );
    expect(screen.getByTestId("rate-option-strike-vol")).toHaveTextContent("21.35%");
    expect(screen.getByTestId("rate-option-strike-vol")).toHaveTextContent("ATM 20.00%");
  });

  it("uses bond defaults for the smile on bond options", () => {
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("ro-smile-toggle"));
    fireEvent.click(screen.getByTestId("instrument-bond-option"));
    expect(screen.getByTestId("ro-smile-beta")).toHaveValue(1);
    expect(screen.getByTestId("ro-smile-rho")).toHaveValue(0.25);
  });

  it("sends no smile while it is off", () => {
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    expect(price.mock.calls[0]?.[0]).not.toHaveProperty("smile");
  });

  it("prices on a normal vol in bp and shows the equivalent Black vol", async () => {
    price.mockReturnValue(
      resolve({
        ...SWAPTION,
        vol: 0.0085,
        strikeVol: 0.0085,
        volType: "normal",
        vegaUnit: "bp",
        equivalentVol: 0.1932,
      })
    );
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("ro-voltype-normal"));
    expect(screen.getByText("Normal vol (bp)")).toBeInTheDocument();
    expect(screen.getByTestId("ro-vol")).toHaveValue(85);
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    await waitFor(() => expect(screen.getByTestId("rate-option-equiv-vol")).toBeInTheDocument());
    expect(price).toHaveBeenCalledWith(expect.objectContaining({ vol: 0.0085, volType: "normal" }));
    expect(screen.getByTestId("rate-option-equiv-vol")).toHaveTextContent("Equivalent Black vol");
    expect(screen.getByTestId("rate-option-equiv-vol")).toHaveTextContent("19.32%");
    expect(screen.getByText("ν Vega (per 1bp vol)")).toBeInTheDocument();
  });

  it("quotes bond options' normal vol in points and goes back to Black", () => {
    render(<RateOptionPricingPanel />);
    fireEvent.click(screen.getByTestId("ro-voltype-normal"));
    fireEvent.click(screen.getByTestId("instrument-bond-option"));
    expect(screen.getByText("Normal vol (points)")).toBeInTheDocument();
    expect(screen.getByTestId("ro-vol")).toHaveValue(6);
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    expect(price).toHaveBeenLastCalledWith(expect.objectContaining({ vol: 6, volType: "normal" }));
    fireEvent.click(screen.getByTestId("ro-voltype-lognormal"));
    fireEvent.click(screen.getByTestId("rate-option-price-btn"));
    expect(price.mock.calls.at(-1)?.[0]).not.toHaveProperty("volType");
    expect(price.mock.calls.at(-1)?.[0].vol).toBe(0.06);
  });
});
