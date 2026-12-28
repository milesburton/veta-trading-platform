import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NARROW_QUERY, useNarrowViewport } from "../useNarrowViewport.ts";

type Listener = () => void;

function mockMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<Listener>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      get matches() {
        return query === NARROW_QUERY && matches;
      },
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => listeners.delete(l),
    }))
  );
  return {
    set(next: boolean) {
      matches = next;
      for (const l of listeners) l();
    },
  };
}

describe("useNarrowViewport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows the narrow media query", () => {
    const media = mockMatchMedia(false);
    const { result } = renderHook(() => useNarrowViewport());
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
    act(() => media.set(false));
    expect(result.current).toBe(false);
  });

  it("is false where matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useNarrowViewport());
    expect(result.current).toBe(false);
  });
});
