import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOVER_CARD_GRACE_MS, useHoverCard } from "../useHoverCard.ts";

const escape = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

describe("useHoverCard", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows, and hides only after the grace period", () => {
    const { result } = renderHook(() => useHoverCard<string>());
    act(() => result.current.show("AAPL"));
    expect(result.current.card.value).toBe("AAPL");
    act(() => result.current.hideSoon());
    act(() => vi.advanceTimersByTime(HOVER_CARD_GRACE_MS - 1));
    expect(result.current.card.value).toBe("AAPL");
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.card.value).toBeNull();
  });

  it("stays while the pointer rests on the card", () => {
    const { result } = renderHook(() => useHoverCard<string>());
    act(() => result.current.show("AAPL"));
    act(() => result.current.hideSoon());
    act(() => result.current.cardProps.onMouseEnter());
    act(() => vi.advanceTimersByTime(HOVER_CARD_GRACE_MS * 5));
    expect(result.current.card.value).toBe("AAPL");
    act(() => result.current.cardProps.onMouseLeave());
    act(() => vi.advanceTimersByTime(HOVER_CARD_GRACE_MS));
    expect(result.current.card.value).toBeNull();
  });

  it("closes on Escape and stays closed until the pointer leaves", () => {
    const { result } = renderHook(() => useHoverCard<string>());
    act(() => result.current.show("AAPL"));
    act(() => escape());
    expect(result.current.card.value).toBeNull();
    act(() => result.current.show("AAPL"));
    expect(result.current.card.value).toBeNull();
    act(() => result.current.hide());
    act(() => result.current.show("MSFT"));
    expect(result.current.card.value).toBe("MSFT");
  });
});
