import { fireEvent, render, screen } from "@testing-library/react";
import { MarketCalendarPanel } from "@veta/frontend/components/MarketCalendarPanel";
import { MarketHolidayBadge } from "@veta/frontend/components/MarketHolidayBadge";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryResult = vi.fn();
let signedIn = true;

vi.mock("../../store/gatewayApi.ts", () => ({
  useGetMarketCalendarQuery: (arg: unknown, options: unknown) => queryResult(arg, options),
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({ auth: { user: signedIn ? { id: "u-1" } : null } }),
}));

function calendar(today: string, coveredThrough = "2027-12-31") {
  const base = { timezone: "UTC", today, coveredThrough };
  return {
    venues: [
      {
        ...base,
        id: "XNAS",
        label: "US equities",
        closures: [{ date: "2026-12-25", name: "Christmas Day" }],
      },
      {
        ...base,
        id: "XLON",
        label: "London",
        closures: [{ date: "2026-12-24", name: "Christmas Eve", closesAt: "12:30" }],
      },
    ],
  };
}

beforeEach(() => {
  queryResult.mockReset();
  signedIn = true;
});

describe("MarketHolidayBadge", () => {
  it("does not poll on the login page", () => {
    signedIn = false;
    queryResult.mockReturnValue({ data: undefined });
    render(<MarketHolidayBadge />);
    expect(queryResult).toHaveBeenCalledWith(undefined, expect.objectContaining({ skip: true }));
  });

  it("stays hidden when no closure is near", () => {
    queryResult.mockReturnValue({ data: calendar("2026-12-07") });
    render(<MarketHolidayBadge />);
    expect(screen.queryByTestId("market-holiday-badge")).toBeNull();
  });

  it("warns about the next closure within a week", () => {
    queryResult.mockReturnValue({ data: calendar("2026-12-21") });
    render(<MarketHolidayBadge />);
    const badge = screen.getByTestId("market-holiday-badge");
    expect(badge).toHaveTextContent("Early close 24 Dec");
    expect(badge.getAttribute("title")).toContain("US equities: Closed (Christmas Day)");
  });

  it("warns when the holiday data is about to run out", () => {
    queryResult.mockReturnValue({ data: calendar("2026-12-07", "2026-12-31") });
    render(<MarketHolidayBadge />);
    expect(screen.getByTestId("market-holiday-badge")).toHaveTextContent(
      "Holiday dates running out"
    );
  });
});

describe("MarketCalendarPanel", () => {
  it("lists closures by date and filters by market", () => {
    queryResult.mockReturnValue({ data: calendar("2026-12-07") });
    render(<MarketCalendarPanel />);
    expect(screen.getByTestId("closure-2026-12-24")).toHaveTextContent("Closes early 12:30");
    expect(screen.getByTestId("closure-2026-12-25")).toHaveTextContent("Closed");
    fireEvent.change(screen.getByLabelText("Market"), { target: { value: "XNAS" } });
    expect(screen.queryByTestId("closure-2026-12-24")).toBeNull();
  });

  it("warns when dates run out and reports a failed load", () => {
    queryResult.mockReturnValue({ data: calendar("2026-12-07", "2026-12-31") });
    const { unmount } = render(<MarketCalendarPanel />);
    expect(screen.getByRole("alert")).toHaveTextContent("US equities, London");
    unmount();
    queryResult.mockReturnValue({ data: undefined, isError: true });
    render(<MarketCalendarPanel />);
    expect(screen.getByText("Market calendar unavailable")).toBeInTheDocument();
  });
});
