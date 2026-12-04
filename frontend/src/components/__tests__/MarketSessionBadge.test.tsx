import { render, screen } from "@testing-library/react";
import { MarketSessionBadge } from "@veta/frontend/components/MarketSessionBadge";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryResult = vi.fn();
let signedIn = true;

vi.mock("../../store/gatewayApi.ts", () => ({
  useGetMarketHoursModeQuery: (arg: unknown, options: unknown) => queryResult(arg, options),
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({ auth: { user: signedIn ? { id: "u-1" } : null } }),
}));

function entry(phaseCode: string, allowOutOfHoursOverride = false) {
  return {
    calendarLabel: "XNAS",
    isOpen: phaseCode === "CONTINUOUS",
    phase: phaseCode,
    phaseCode,
    allowOutOfHoursOverride,
  };
}

function data(phaseCode: string, override = false) {
  return {
    assetClasses: {
      equity: entry(phaseCode, override),
      fx: entry("CONTINUOUS"),
      commodity: entry("CLOSED"),
      bond: entry("CLOSED"),
    },
  };
}

describe("MarketSessionBadge", () => {
  beforeEach(() => {
    queryResult.mockReset();
    signedIn = true;
  });

  it("does not poll on the login page", () => {
    signedIn = false;
    queryResult.mockReturnValue({ data: undefined });
    render(<MarketSessionBadge />);
    expect(queryResult).toHaveBeenCalledWith(undefined, expect.objectContaining({ skip: true }));
  });

  it("renders nothing until market hours have loaded", () => {
    queryResult.mockReturnValue({ data: undefined });
    render(<MarketSessionBadge />);
    expect(screen.queryByTestId("market-session-badge")).toBeNull();
  });

  it("shows regular hours during the continuous session", () => {
    queryResult.mockReturnValue({ data: data("CONTINUOUS") });
    render(<MarketSessionBadge />);
    const badge = screen.getByTestId("market-session-badge");
    expect(badge).toHaveTextContent("Regular hours");
    expect(badge.getAttribute("data-session")).toBe("regular");
  });

  it("marks a closed market that the simulator keeps ticking", () => {
    queryResult.mockReturnValue({ data: data("CLOSED", true) });
    render(<MarketSessionBadge />);
    const badge = screen.getByTestId("market-session-badge");
    expect(badge).toHaveTextContent("Closed · sim ticking");
    expect(badge.getAttribute("title")).toContain("Equities (XNAS)");
  });

  it("shows after hours once the regular session has closed", () => {
    queryResult.mockReturnValue({ data: data("AFTER_HOURS") });
    render(<MarketSessionBadge />);
    const badge = screen.getByTestId("market-session-badge");
    expect(badge).toHaveTextContent("After hours");
    expect(badge.getAttribute("data-session")).toBe("after-hours");
  });
});
