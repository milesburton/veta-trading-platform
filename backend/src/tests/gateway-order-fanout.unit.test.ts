import type { EntitledRow } from "#veta/entitlements";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { fanOutOrderEvent, orderEventRow } from "../gateway/order-fanout.ts";
import { createDeskResolver } from "../lib/order-desks.ts";

test("[order-fanout] an event's row carries its owner and desk group", () => {
  assertEquals(orderEventRow("u1", "fx"), { userId: "u1", visibleTo: 8n, requires: 0n });
  assertEquals(orderEventRow(null, null), { userId: null, visibleTo: 0n, requires: 0n });
});

test("[order-fanout] children inherit the desk of an order already seen", async () => {
  const desks = createDeskResolver(() => Promise.resolve(null));
  const sent: EntitledRow[] = [];
  const send = (row: EntitledRow) => sent.push(row);
  await fanOutOrderEvent("orders.new", { orderId: "o1", userId: "u1", desk: "fi" }, desks, send);
  await fanOutOrderEvent("orders.child", { parentOrderId: "o1", userId: "u1" }, desks, send);
  await fanOutOrderEvent("orders.filled", { orderId: "o2", userId: "u2", desk: 7 }, desks, send);
  assertEquals(
    sent.map((r) => r.visibleTo),
    [4n, 4n, 0n]
  );
});
