import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useThemeColors } from "../tokens.ts";

describe("useThemeColors", () => {
  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });

  it("defaults to dark when no theme is set", () => {
    const { result } = renderHook(() => useThemeColors());
    expect(result.current).toBe("dark");
  });

  it("re-renders after data-theme changes", async () => {
    const { result } = renderHook(() => useThemeColors());
    act(() => {
      document.documentElement.dataset.theme = "light";
    });
    await waitFor(() => expect(result.current).toBe("light"));
  });
});
