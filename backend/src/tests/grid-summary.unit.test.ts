import { test } from "#veta/test";
import { assertAlmostEquals, assertEquals } from "#veta/test-assert";
import { pivotOrders, summariseOrders } from "../lib/grid-summary.ts";

const order = (over: Record<string, unknown>) => ({
  asset: "AAPL",
  side: "BUY",
  strategy: "TWAP",
  status: "filled",
  quantity: 100,
  filled: 0,
  children: [],
  ...over,
});
const fill = (filledQty: number, avgFillPrice: number) => ({ filledQty, avgFillPrice });

const ORDERS = [
  order({ quantity: 100, filled: 100, children: [fill(60, 10), fill(40, 20)] }),
  order({ quantity: 300, filled: 100, side: "SELL", children: [fill(100, 30)] }),
  order({ asset: "MSFT", quantity: 200, filled: 0, strategy: "VWAP", status: "expired" }),
];

test("summary totals, averages and volume-weights the fill price", () => {
  const s = summariseOrders(ORDERS.slice(0, 2));
  assertEquals([s.orders, s.quantity, s.filled, s.avgQuantity, s.fillPct], [2, 400, 200, 200, 0.5]);
  assertEquals([s.filledValue, s.currency], [4_400, "USD"]);
  assertAlmostEquals(s.avgFillPrice ?? 0, 22);
});

test("summary gives no average price across instruments", () => {
  const s = summariseOrders(ORDERS);
  assertEquals(s.filledValue, 4_400);
  assertEquals(s.avgFillPrice, null);
});

test("summary gives no value across currencies", () => {
  const yen = order({ asset: "USD/JPY", filled: 100, children: [fill(100, 150)] });
  assertEquals(summariseOrders([yen]).currency, "JPY");
  const mixed = summariseOrders([...ORDERS, yen]);
  assertEquals([mixed.filledValue, mixed.currency], [null, null]);
});

test("summary of no orders is zero, not NaN", () => {
  const s = summariseOrders([]);
  assertEquals([s.orders, s.avgQuantity, s.fillPct, s.avgFillPrice], [0, 0, 0, null]);
});

test("pivot splits rows by columns and totals both ways", () => {
  const p = pivotOrders(ORDERS, { rowField: "asset", columnField: "side" });
  assertEquals(p.columns, ["BUY", "SELL"]);
  assertEquals(
    p.rows.map((r) => [r.key, r.total.orders, r.cells.BUY?.quantity, r.cells.SELL?.quantity]),
    [
      ["AAPL", 2, 100, 300],
      ["MSFT", 1, 200, undefined],
    ]
  );
  assertEquals(p.columnTotals.BUY.orders, 2);
});

test("pivot works without columns and labels missing values", () => {
  const p = pivotOrders(ORDERS, { rowField: "userId", columnField: null });
  assertEquals(p.columns, []);
  assertEquals(
    p.rows.map((r) => [r.key, r.total.orders]),
    [["n/a", 3]]
  );
});
