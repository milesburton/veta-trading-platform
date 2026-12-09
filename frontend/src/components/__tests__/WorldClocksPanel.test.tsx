import { render, screen } from "@testing-library/react";
import { WorldClocksPanel } from "@veta/frontend/components/WorldClocksPanel";
import { FINANCIAL_CENTERS } from "@veta/frontend/domain/market/financialCenters";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const queryResult = vi.fn((_arg: unknown, _options: unknown) => ({ data: undefined as unknown }));

vi.mock("../../store/gatewayApi.ts", () => ({
  useGetMarketCalendarQuery: (arg: unknown, options: unknown) => queryResult(arg, options),
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({ auth: { user: { id: "u-1" } } }),
}));

describe("WorldClocksPanel", () => {
  it("renders the panel header", () => {
    render(<WorldClocksPanel />);
    expect(screen.getByText("World Clocks")).toBeInTheDocument();
  });

  it("renders one row per financial centre", () => {
    render(<WorldClocksPanel />);
    for (const center of FINANCIAL_CENTERS) {
      expect(screen.getByTestId(`clock-${center.id}`)).toBeInTheDocument();
      expect(screen.getByText(center.label)).toBeInTheDocument();
    }
  });
});

describe("WorldClocksPanel, session badges", () => {
  beforeEach(() => {
    // Wednesday 2026-08-05 14:00 UTC = 10:00 America/New_York (open), 23:00 Asia/Tokyo (closed)
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T14:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows Open for a centre currently in its trading session", () => {
    render(<WorldClocksPanel />);
    const nyc = screen.getByTestId("clock-NYC");
    expect(nyc).toHaveTextContent("Open");
  });

  it("shows Closed for a centre outside its trading session", () => {
    render(<WorldClocksPanel />);
    const tyo = screen.getByTestId("clock-TYO");
    expect(tyo).toHaveTextContent("Closed");
  });
});

describe("WorldClocksPanel, holidays", () => {
  afterEach(() => {
    vi.useRealTimers();
    queryResult.mockReset();
    queryResult.mockReturnValue({ data: undefined });
  });

  it("shows Holiday with its name on a venue closure", () => {
    vi.useFakeTimers();
    // Friday 2026-12-25 15:00 UTC = 10:00 New York
    vi.setSystemTime(new Date("2026-12-25T15:00:00Z"));
    queryResult.mockReturnValue({
      data: {
        venues: [
          {
            id: "XNAS",
            label: "US equities",
            timezone: "America/New_York",
            today: "2026-12-25",
            coveredThrough: "2027-12-31",
            closures: [{ date: "2026-12-25", name: "Christmas Day" }],
          },
        ],
      },
    });
    render(<WorldClocksPanel />);
    expect(screen.getByTestId("clock-NYC")).toHaveTextContent("Holiday");
    expect(screen.getByTestId("clock-note-NYC")).toHaveTextContent("Christmas Day");
  });

  it("shows Lunch during the Tokyo lunch break", () => {
    vi.useFakeTimers();
    // Wednesday 2026-08-05 03:00 UTC = 12:00 Tokyo
    vi.setSystemTime(new Date("2026-08-05T03:00:00Z"));
    render(<WorldClocksPanel />);
    expect(screen.getByTestId("clock-TYO")).toHaveTextContent("Lunch");
  });

  it("says when a centre's holidays are not tracked", () => {
    render(<WorldClocksPanel />);
    expect(screen.getByTestId("clock-note-SYD")).toHaveTextContent("Holidays not tracked");
    expect(screen.queryByTestId("clock-note-LON")).not.toBeInTheDocument();
  });
});
