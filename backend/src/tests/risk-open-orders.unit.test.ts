import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { WorkingOrder } from "../risk-engine/checks.ts";
import { createOpenOrderTracker } from "../risk-engine/open-orders.ts";

function makeTracker() {
  const counts = new Map<string, number>();
  const working: WorkingOrder[] = [];
  const tracker = createOpenOrderTracker(counts, working);
  return { tracker, counts, working };
}

test("[open-orders] submitted order increments active count", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  assertEquals(counts.get("u1"), 1);
});

test("[open-orders] routed order adds a working order entry", () => {
  const { tracker, working } = makeTracker();
  tracker("orders.submitted", {
    orderId: "o1",
    userId: "u1",
    quantity: 100,
    asset: "AAPL",
    side: "BUY",
  });
  tracker("orders.routed", {
    orderId: "o1",
    userId: "u1",
    quantity: 100,
    asset: "AAPL",
    side: "BUY",
  });
  assertEquals(working.length, 1);
  assertEquals(working[0].symbol, "AAPL");
  assertEquals(working[0].side, "BUY");
});

test("[open-orders] partial fill does not close the order", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.filled", { parentOrderId: "o1", userId: "u1", filledQty: 50 });
  assertEquals(counts.get("u1"), 1);
});

test("[open-orders] full fill closes the order and decrements count", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.filled", { parentOrderId: "o1", userId: "u1", filledQty: 100 });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] overfill closes the order (remaining goes negative past tolerance)", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.filled", { parentOrderId: "o1", userId: "u1", filledQty: 101 });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] expired closes the order", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.expired", { orderId: "o1", userId: "u1" });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] rejected closes the order", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.rejected", { orderId: "o1", userId: "u1" });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] cancelled closes the order", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 100 });
  tracker("orders.cancelled", { orderId: "o1", userId: "u1" });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] full fill removes working order entry", () => {
  const { tracker, working } = makeTracker();
  tracker("orders.submitted", {
    orderId: "o1",
    userId: "u1",
    quantity: 100,
    asset: "AAPL",
    side: "BUY",
  });
  tracker("orders.routed", {
    orderId: "o1",
    userId: "u1",
    quantity: 100,
    asset: "AAPL",
    side: "BUY",
  });
  tracker("orders.filled", { parentOrderId: "o1", userId: "u1", filledQty: 100 });
  assertEquals(working.length, 0);
});

test("[open-orders] count never goes below zero on spurious close", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.expired", { orderId: "unknown", userId: "u1" });
  assertEquals(counts.get("u1"), undefined);
});

test("[open-orders] multiple users tracked independently", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 10 });
  tracker("orders.submitted", { orderId: "o2", userId: "u2", quantity: 10 });
  tracker("orders.filled", { parentOrderId: "o1", userId: "u1", filledQty: 10 });
  assertEquals(counts.get("u1"), 0);
  assertEquals(counts.get("u2"), 1);
});

test("[open-orders] lookup by clientOrderId when orderId absent on fill", () => {
  const { tracker, counts } = makeTracker();
  tracker("orders.submitted", {
    orderId: "o1",
    clientOrderId: "c1",
    userId: "u1",
    quantity: 100,
  });
  tracker("orders.filled", {
    parentOrderId: "o1",
    clientOrderId: "c1",
    userId: "u1",
    filledQty: 100,
  });
  assertEquals(counts.get("u1"), 0);
});

test("[open-orders] returns userId from event when order not found", () => {
  const { tracker } = makeTracker();
  const result = tracker("orders.filled", { parentOrderId: "nope", userId: "u99", filledQty: 1 });
  assertEquals(result, "u99");
});

test("[open-orders] returns userId from tracked order when event has no userId", () => {
  const { tracker } = makeTracker();
  tracker("orders.submitted", { orderId: "o1", userId: "u1", quantity: 10 });
  const result = tracker("orders.filled", { parentOrderId: "o1", filledQty: 5 });
  assertEquals(result, "u1");
});
