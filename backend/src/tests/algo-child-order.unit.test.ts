import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { type ChildOrderInput, roundTo, sendChildOrder } from "../algo/child-order.ts";
import { OrderChildSchema } from "../schemas/orders.ts";

const child: ChildOrderInput = {
  childId: "ord-1-ap-1",
  parentOrderId: "ord-1",
  algo: "ARRIVAL_PRICE",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  marketPrice: 348.18,
  ts: 1_796_740_000_000,
};

test("rounded drift and signal values are accepted by the EMS schema", () => {
  const parsed = OrderChildSchema.safeParse({
    ...child,
    driftBps: roundTo(-3.14159, 1),
    signalBps: roundTo(12.3456, 2),
  });
  assertEquals(parsed.success, true);
  assertEquals(parsed.data?.driftBps, -3.1);
  assertEquals(parsed.data?.signalBps, 12.35);
});

test("the EMS schema refuses a drift sent as text and a zero price", () => {
  assertEquals(OrderChildSchema.safeParse({ ...child, driftBps: "-3.1" }).success, false);
  assertEquals(OrderChildSchema.safeParse({ ...child, marketPrice: 0 }).success, false);
});

test("sendChildOrder publishes to orders.child and survives a failed send", async () => {
  const sent: [string, unknown][] = [];
  await sendChildOrder(
    {
      send: async (topic, value) => {
        sent.push([topic, value]);
      },
    },
    child
  );
  assertEquals(sent, [["orders.child", child]]);
  await sendChildOrder({ send: () => Promise.reject(new Error("down")) }, child);
  await sendChildOrder(null, child);
});
