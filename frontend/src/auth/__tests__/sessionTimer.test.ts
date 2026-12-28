import { describe, expect, it } from "vitest";
import { formatRemaining, WARN_BEFORE_MS, warnDelay } from "../sessionTimer.ts";

describe("sessionTimer", () => {
  it("warns two minutes before the session ends", () => {
    expect(warnDelay(10 * 60_000, 0)).toBe(10 * 60_000 - WARN_BEFORE_MS);
    expect(warnDelay(60_000, 0)).toBe(0);
  });

  it("formats the time left", () => {
    expect(formatRemaining(119_001)).toBe("2:00");
    expect(formatRemaining(61_000)).toBe("1:01");
    expect(formatRemaining(-5)).toBe("0:00");
  });
});
