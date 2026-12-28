import { act, render, screen } from "@testing-library/react";
import { Announce, announce, LiveAnnouncer } from "@veta/frontend/components/LiveAnnouncer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@veta/frontend/store/hooks.ts", () => ({
  useAppSelector: () => [],
}));

describe("LiveAnnouncer (WCAG 4.1.3)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps both regions mounted and fills them on announce", () => {
    render(<LiveAnnouncer />);
    expect(screen.getByTestId("live-announcer-polite")).toHaveAttribute("role", "status");
    expect(screen.getByTestId("live-announcer-assertive")).toHaveAttribute("role", "alert");
    act(() => {
      announce("Link copied!");
      announce("Kill switch engaged", "assertive");
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByTestId("live-announcer-polite")).toHaveTextContent("Link copied!");
    expect(screen.getByTestId("live-announcer-assertive")).toHaveTextContent("Kill switch engaged");
  });

  it("<Announce> reads out its message when it appears", () => {
    render(
      <>
        <LiveAnnouncer />
        <Announce message="Opened ticket" />
      </>
    );
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByTestId("live-announcer-polite")).toHaveTextContent("Opened ticket");
  });
});
