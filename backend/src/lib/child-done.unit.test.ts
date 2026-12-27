import { OrderChildDoneSchema, type OrderChild } from "#veta/schemas/orders";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { childDoneEvent, childDoneEventsEnabled } from "./child-done.ts";

const child: OrderChild = {
  childId: "ch-1",
  parentOrderId: "oms-1",
  clientOrderId: "cli-1",
  userId: "trader-1",
  algo: "TWAP",
  asset: "EUR/USD",
  side: "BUY",
  quantity: 30,
  ts: 1_000,
};

test("childDoneEvent carries the child's identity and total fill", () => {
  const event = childDoneEvent(child, 12, "ioc", 2_000);
  assertEquals(OrderChildDoneSchema.parse(event), event);
  assertEquals(event.filledQty, 12);
  assertEquals(event.reason, "ioc");
  assertEquals(event.parentOrderId, "oms-1");
  assertEquals(event.ts, 2_000);
});

test("childDoneEvent keeps the fill between zero and the child quantity", () => {
  assertEquals(childDoneEvent(child, 50, "filled", 0).filledQty, 30);
  assertEquals(childDoneEvent(child, -1, "ioc", 0).filledQty, 0);
});

test("childDoneEvent leaves out ids the child does not have", () => {
  const { clientOrderId: _c, userId: _u, ...bare } = child;
  const event = childDoneEvent(bare, 0, "unknown-asset", 0);
  assertEquals("clientOrderId" in event, false);
  assertEquals("userId" in event, false);
});

test("done events are off unless EMS_CHILD_DONE_EVENTS is true", () => {
  assertEquals(childDoneEventsEnabled({}), false);
  assertEquals(childDoneEventsEnabled({ EMS_CHILD_DONE_EVENTS: "1" }), false);
  assertEquals(childDoneEventsEnabled({ EMS_CHILD_DONE_EVENTS: "true" }), true);
});
