import { describe, expect, it } from "vite-plus/test";
import type { ChildOrder } from "../../types.ts";
import { mergeChild } from "../childMerge.ts";

const slice: ChildOrder = {
  id: "c1",
  parentId: "p1",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  limitPrice: 50,
  status: "working",
  filled: 0,
  submittedAt: 0,
  restsUntil: 60_000,
};

const fill = (filled: number, price: number, commission: number): ChildOrder => ({
  ...slice,
  restsUntil: undefined,
  status: "filled",
  filled,
  avgFillPrice: price,
  commissionUSD: commission,
});

describe("mergeChild", () => {
  it("keeps a partly filled resting child working", () => {
    const merged = mergeChild(slice, fill(30, 50, 0.3));
    expect(merged).toMatchObject({ status: "working", filled: 30, restsUntil: 60_000 });
  });

  it("adds up later fills: weighted average price and summed commission", () => {
    const first = mergeChild(slice, fill(40, 50, 0.4));
    const second = mergeChild(first, { ...fill(100, 51, 0.6), avgFillPrice: 51 });
    expect(second.filled).toBe(100);
    expect(second.avgFillPrice).toBeCloseTo((40 * 50 + 60 * 51) / 100);
    expect(second.commissionUSD).toBeCloseTo(1.0);
    expect(second.status).toBe("filled");
  });

  it("keeps the fills when the slice event arrives after them", () => {
    const filled = mergeChild(slice, fill(30, 50, 0.3));
    const late = mergeChild(filled, slice);
    expect(late).toMatchObject({ filled: 30, avgFillPrice: 50, restsUntil: 60_000 });
  });

  it("leaves an immediate-or-cancel child filled even when part was not", () => {
    const ioc = { ...slice, restsUntil: undefined };
    expect(mergeChild(ioc, fill(30, 50, 0.3)).status).toBe("filled");
  });
});
