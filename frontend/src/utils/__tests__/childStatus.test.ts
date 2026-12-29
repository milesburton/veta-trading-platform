import { describe, expect, it } from "vite-plus/test";
import type { ChildOrder } from "../../types.ts";
import { childDisplayStatus, isResting, restingQty } from "../childStatus.ts";

const NOW = 1_000_000;
const child: ChildOrder = {
  id: "c1",
  parentId: "p1",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  limitPrice: 50,
  status: "working",
  filled: 30,
  submittedAt: 0,
  restsUntil: NOW + 5_000,
};

describe("childStatus", () => {
  it("a working child with time and quantity left is resting", () => {
    expect(isResting(child, NOW)).toBe(true);
    expect(childDisplayStatus(child, NOW)).toBe("resting");
    expect(restingQty(child, NOW)).toBe(70);
  });

  it("stops resting when its time is up, it is filled, or it never rested", () => {
    expect(isResting(child, NOW + 5_000)).toBe(false);
    expect(isResting({ ...child, filled: 100 }, NOW)).toBe(false);
    expect(isResting({ ...child, restsUntil: undefined }, NOW)).toBe(false);
    expect(childDisplayStatus({ ...child, status: "filled", filled: 100 }, NOW)).toBe("filled");
    expect(restingQty({ ...child, restsUntil: undefined }, NOW)).toBe(0);
  });
});
