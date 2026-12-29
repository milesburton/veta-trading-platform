import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { reconstructOrdersFromRows } from "./order-reconstruction.ts";

const submitted = [
  "o1",
  "orders.submitted",
  new Date(0),
  "AAPL",
  "BUY",
  "100",
  "50",
  "LIMIT",
  "u1",
  null,
  { clientOrderId: "c1", expiresAt: 600 },
];

// Activity rows: order_id, event_type, ts, side, quantity, limit_price, filled_qty, child_id,
// fill_price, the child's own expiry, and a done record's reason.
const child = (expiresAt: string | null) => [
  "o1",
  "orders.child",
  new Date(1_000),
  "BUY",
  "100",
  "50",
  null,
  "k1",
  null,
  expiresAt,
  null,
];
const fill = (qty: string, price: string, ts: number) => [
  "o1",
  "orders.filled",
  new Date(ts),
  null,
  null,
  null,
  qty,
  "k1",
  price,
  null,
  null,
];
const done = [
  "o1",
  "orders.child.done",
  new Date(9_000),
  null,
  null,
  null,
  null,
  "k1",
  null,
  null,
  "expired",
];

const childOf = (activity: unknown[][]) => {
  const [order] = reconstructOrdersFromRows([submitted], activity);
  return (order.children as Record<string, unknown>[])[0];
};

test("[reconstruction] a resting child is working, with the time it rests until", () => {
  const k1 = childOf([child("61000")]);
  assertEquals(k1.status, "working");
  assertEquals(k1.restsUntil, 61_000);
});

test("[reconstruction] a resting child stays working through partial fills, averaging them", () => {
  const k1 = childOf([child("61000"), fill("40", "50", 2_000), fill("20", "53", 3_000)]);
  assertEquals(k1.status, "working");
  assertEquals(k1.filled, 60);
  assertEquals(k1.avgFillPrice, (40 * 50 + 20 * 53) / 60);
});

test("[reconstruction] its done record ends the rest", () => {
  const partly = childOf([child("61000"), fill("40", "50", 2_000), done]);
  assertEquals(partly.status, "filled");
  assert(!("restsUntil" in partly), "restsUntil should be cleared");
  assertEquals(childOf([child("61000"), done]).status, "expired");
});

test("[reconstruction] an immediate-or-cancel child is unchanged", () => {
  assertEquals(childOf([child(null)]).status, "pending");
  assertEquals(childOf([child(null), fill("40", "50", 2_000)]).status, "filled");
  assertEquals(childOf([child(null), fill("40", "50", 2_000), done]).status, "filled");
});
