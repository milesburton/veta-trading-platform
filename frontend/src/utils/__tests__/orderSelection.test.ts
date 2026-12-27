import { orderSelection } from "@veta/frontend/utils/orderSelection";
import { describe, expect, it } from "vite-plus/test";

const orders = [
  { id: "o1", asset: "MSFT" },
  { id: "o2", asset: "US10Y" },
];

describe("orderSelection", () => {
  it("selects the order and its instrument", () => {
    expect(orderSelection(orders, "o2")).toEqual({ selectedOrderId: "o2", selectedAsset: "US10Y" });
  });

  it("clears the order but keeps the instrument when deselecting", () => {
    expect(orderSelection(orders, null)).toEqual({ selectedOrderId: null });
  });

  it("sends only the id for an order it cannot find", () => {
    expect(orderSelection(orders, "gone")).toEqual({ selectedOrderId: "gone" });
  });
});
