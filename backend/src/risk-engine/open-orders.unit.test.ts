import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { WorkingOrder } from "./checks.ts";
import { createOpenOrderTracker } from "./open-orders.ts";

function setup() {
  const counts = new Map<string, number>();
  const working: WorkingOrder[] = [];
  const track = createOpenOrderTracker(counts, working);
  const order = { userId: "u-1", orderId: "o-1", clientOrderId: "c-1", asset: "EUR/USD" };
  track("orders.submitted", { ...order, quantity: 100 });
  track("orders.routed", { ...order, side: "BUY" });
  return { track, open: () => [counts.get("u-1"), working.length] };
}

test("an order stays open through partial fills and closes when fully filled", () => {
  const { track, open } = setup();
  track("orders.filled", { userId: "u-1", parentOrderId: "o-1", filledQty: 60 });
  assertEquals(open(), [1, 1]);
  track("orders.filled", { userId: "u-1", parentOrderId: "o-1", filledQty: 40 });
  assertEquals(open(), [0, 0]);
});

test("events without a trader id are matched to the trader who placed the order", () => {
  const { track, open } = setup();
  assertEquals(track("orders.filled", { parentOrderId: "o-1", filledQty: 10 }), "u-1");
  assertEquals(track("orders.expired", { orderId: "o-1" }), "u-1");
  assertEquals(open(), [0, 0]);
});

test("rejecting an order that was never open does not release another one", () => {
  const { track, open } = setup();
  track("orders.rejected", { userId: "u-1", clientOrderId: "c-2" });
  track("orders.cancelled", { userId: "u-2", clientOrderId: "c-1" });
  assertEquals(open(), [1, 1]);
});

test("an order counts once when its routed event arrives before its submitted event", () => {
  const counts = new Map<string, number>();
  const working: WorkingOrder[] = [];
  const track = createOpenOrderTracker(counts, working);
  const order = { userId: "u-1", orderId: "o-1", asset: "AAPL", side: "BUY", quantity: 10 };
  track("orders.routed", order);
  track("orders.submitted", order);
  assertEquals([counts.get("u-1"), working.length], [1, 1]);
});
