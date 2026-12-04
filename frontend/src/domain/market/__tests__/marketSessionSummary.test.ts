import type { MarketPhase } from "@veta/frontend/domain/market/marketSession";
import { equitySession } from "@veta/frontend/domain/market/marketSessionSummary";
import type { AssetClassMarketHours, MarketHoursConfig } from "@veta/frontend/types/marketHours";
import { describe, expect, it } from "vite-plus/test";

function config(equity: Partial<AssetClassMarketHours>): MarketHoursConfig {
  const base: AssetClassMarketHours = {
    calendarLabel: "XNAS",
    isOpen: false,
    phase: "Market Closed",
    allowOutOfHoursOverride: false,
  };
  return {
    assetClasses: {
      equity: { ...base, ...equity },
      fx: { ...base, calendarLabel: "FX", isOpen: true },
      commodity: base,
      bond: base,
    },
  };
}

describe("equitySession", () => {
  it.each<[MarketPhase, string]>([
    ["PRE_OPEN", "Pre-open"],
    ["OPENING_AUCTION", "Regular hours"],
    ["CONTINUOUS", "Regular hours"],
    ["CLOSING_AUCTION", "Regular hours"],
    ["HALTED", "Halted"],
    ["CLOSED", "Closed"],
    ["PRE_MARKET", "Pre-market"],
    ["AFTER_HOURS", "After hours"],
  ])("labels %s as %s", (phaseCode, label) => {
    expect(equitySession(config({ phaseCode })).label).toBe(label);
  });

  it("falls back to isOpen when an older gateway sends no phase code", () => {
    expect(equitySession(config({ isOpen: true })).kind).toBe("regular");
    expect(equitySession(config({ isOpen: false })).kind).toBe("closed");
  });

  it("flags simulated ticking when equities tick outside the real session", () => {
    const summary = equitySession(config({ phaseCode: "CLOSED", allowOutOfHoursOverride: true }));
    expect(summary.simTicking).toBe(true);
  });

  it("does not flag simulated ticking during regular hours", () => {
    const summary = equitySession(
      config({ phaseCode: "CONTINUOUS", allowOutOfHoursOverride: true })
    );
    expect(summary.simTicking).toBe(false);
  });
});
