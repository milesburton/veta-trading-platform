import { performLogout } from "@veta/frontend/auth/logout";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const recorder = () => {
  const calls: string[] = [];
  return {
    calls,
    cleanup: (name: string) => () => calls.push(name),
    navigate: () => calls.push("navigate"),
  };
};

describe("auth/logout", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clears local state and navigates after the server answers", async () => {
    const r = recorder();
    await performLogout({
      request: () => Promise.resolve({ data: null }),
      cleanups: [r.cleanup("storage"), r.cleanup("store")],
      navigate: r.navigate,
    });
    expect(r.calls).toEqual(["storage", "store", "navigate"]);
  });

  it("still navigates when the request fails or throws synchronously", async () => {
    const failed = recorder();
    await performLogout({
      request: () => Promise.reject(new Error("401")),
      cleanups: [],
      navigate: failed.navigate,
    });
    const thrown = recorder();
    await performLogout({
      request: () => {
        throw new Error("boom");
      },
      cleanups: [],
      navigate: thrown.navigate,
    });
    expect(failed.calls).toEqual(["navigate"]);
    expect(thrown.calls).toEqual(["navigate"]);
  });

  it("gives up waiting for a stalled request after the timeout", async () => {
    vi.useFakeTimers();
    const r = recorder();
    const done = performLogout({
      request: () => new Promise(() => undefined),
      cleanups: [r.cleanup("store")],
      navigate: r.navigate,
      timeoutMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(r.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(r.calls).toEqual(["store", "navigate"]);
  });

  it("runs every clean-up step and navigates even if one throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = recorder();
    await performLogout({
      request: () => Promise.resolve(),
      cleanups: [
        () => {
          throw new Error("listener blew up");
        },
        r.cleanup("store"),
      ],
      navigate: r.navigate,
    });
    expect(r.calls).toEqual(["store", "navigate"]);
  });
});
