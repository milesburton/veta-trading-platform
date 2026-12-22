import { completesByQuantity, needsLimitPrice } from "#veta/algo-catalogue";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { NO_SIDE_FILLS, type OrderProgress } from "../algo/fill-progress.ts";
import {
  type LegChild,
  type LegPlugin,
  type LegRuntime,
  type LegStepResult,
  legFills,
  legStep,
  planChildren,
  startLegRuntime,
} from "../algo/host/legs.ts";
import type { Quote, WorkingOrder } from "../algo/host/plugin.ts";
import {
  bracketPlugin,
  ENTRY,
  exitPrices,
  STOP_LOSS,
  TAKE_PROFIT,
} from "../algo/host/plugins/bracket.ts";
import { isLegPlugin, PLUGINS } from "../algo/host/plugins/index.ts";
import { FIRST, ocoPlugin, SECOND } from "../algo/host/plugins/oco.ts";
import { summariseFills } from "../journal/order-progress.ts";
import { reconstructOrdersFromRows } from "../journal/order-reconstruction.ts";

const bracket = bracketPlugin as LegPlugin<unknown>;
const oco = ocoPlugin as LegPlugin<unknown>;
const at = (mid: number): Quote => ({ bid: mid - 0.01, ask: mid + 0.01, mid });
const NO_CAP = () => 1_000_000;

const order = (overrides: Partial<WorkingOrder> = {}): WorkingOrder => ({
  orderId: "ord-1",
  strategy: "BRACKET",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  limitPrice: 100.5,
  receivedAt: 0,
  expiresAt: 600_000,
  ...overrides,
});

/** Progress where each listed child filled `qty` at `price`. */
const progress = (
  fills: Record<string, { qty: number; price: number }> = {},
  doneChildIds: string[] = []
): OrderProgress => ({
  orderId: "ord-1",
  filledQty: Object.values(fills).reduce((sum, f) => sum + f.qty, 0),
  avgFillPrice: 0,
  filledChildIds: Object.keys(fills),
  doneChildIds,
  sides: NO_SIDE_FILLS,
  children: Object.fromEntries(
    Object.entries(fills).map(([id, f]) => [
      id,
      { qty: f.qty, fillQty: f.qty, notional: f.qty * f.price },
    ])
  ),
});

const run = (
  runtime: LegRuntime,
  plugin: LegPlugin<unknown>,
  now: number,
  p: OrderProgress | null,
  quote: Quote
): LegStepResult => legStep(runtime, plugin, p, { AAPL: quote }, NO_CAP, now);

const children = (result: LegStepResult): readonly LegChild[] =>
  result.kind === "working" ? result.children : [];

const runtimeOf = (result: LegStepResult): LegRuntime => {
  if (result.kind !== "working") throw new Error(`expected working, got ${result.kind}`);
  return result.runtime;
};

// ── Catalogue ────────────────────────────────────────────────────────────────

test("[legs] BRACKET and OCO are linked-leg plugins that the host ends itself", () => {
  assert(isLegPlugin(PLUGINS.BRACKET));
  assert(isLegPlugin(PLUGINS.OCO));
  assertEquals(completesByQuantity("BRACKET"), false);
  assertEquals(completesByQuantity("OCO"), false);
  assertEquals(completesByQuantity("MARKET_MAKER"), false);
  assertEquals(completesByQuantity("TWAP"), true);
  assertEquals(completesByQuantity("PEG"), true);
  assertEquals(needsLimitPrice("OCO"), true);
  assertEquals(needsLimitPrice("BRACKET"), false);
});

// ── Host runtime ─────────────────────────────────────────────────────────────

test("[legs] the host waits without journal progress and expires at the deadline", () => {
  const runtime = startLegRuntime(order(), {}, bracket);
  assertEquals(children(run(runtime, bracket, 1_000, null, at(100))), []);
  assertEquals(run(runtime, bracket, 600_000, progress(), at(100)).kind, "expired");
});

test("[legs] children carry their leg in the id and one per leg is in flight", () => {
  const runtime = startLegRuntime(order(), {}, bracket);
  const first = run(runtime, bracket, 1_000, progress(), at(100));
  assertEquals(
    children(first).map((c) => [c.childId, c.leg, c.side, c.quantity, c.limitPrice]),
    [["ord-1-bracket-entry-1", ENTRY, "BUY", 100, 100.5]]
  );
  // Still in flight: nothing more for that leg.
  assertEquals(children(run(runtimeOf(first), bracket, 1_600, progress(), at(100))), []);
});

test("[legs] leg fills add up the leg's children and average their prices", () => {
  const runtime: Pick<LegRuntime, "childLegs" | "inFlight"> = {
    childLegs: { c1: ENTRY, c2: ENTRY, c3: TAKE_PROFIT },
    inFlight: { [TAKE_PROFIT]: { childId: "c3", quantity: 10, sentAt: 0 } },
  };
  const fills = legFills(
    runtime,
    progress({ c1: { qty: 30, price: 100 }, c2: { qty: 10, price: 104 } })
  );
  assertEquals(fills[ENTRY], { qty: 40, avgPrice: 101, inFlight: false });
  assertEquals(fills[TAKE_PROFIT], { qty: 0, avgPrice: 0, inFlight: true });
});

test("[legs] planned children respect depth, skip busy legs and bad prices", () => {
  const runtime = {
    ...startLegRuntime(order(), {}, bracket),
    inFlight: { busy: { childId: "x", quantity: 1, sentAt: 0 } },
  };
  const planned = planChildren(
    runtime,
    [
      { leg: "a", asset: "AAPL", side: "BUY", quantity: 500 },
      { leg: "a", asset: "AAPL", side: "BUY", quantity: 10 },
      { leg: "busy", asset: "AAPL", side: "BUY", quantity: 10 },
      { leg: "bad", asset: "AAPL", side: "BUY", quantity: 10, limitPrice: 0 },
      { leg: "b", asset: "MSFT", side: "SELL", quantity: 10, limitPrice: 99.123456 },
    ],
    (asset) => (asset === "AAPL" ? 200 : 1_000)
  );
  assertEquals(
    planned.map((c) => [c.leg, c.asset, c.quantity, c.limitPrice, c.sliceIndex]),
    [
      ["a", "AAPL", 200, undefined, 0],
      ["b", "MSFT", 10, 99.1235, 1],
    ]
  );
});

test("[legs] an ending order waits for children in flight before it ends", () => {
  const runtime: LegRuntime = {
    ...startLegRuntime(order({ strategy: "OCO" }), {}, oco),
    inFlight: { [FIRST]: { childId: "c1", quantity: 100, sentAt: 1_000 } },
    childLegs: { c1: FIRST },
    end: { reason: "complete", note: "filled" },
  };
  assertEquals(run(runtime, oco, 1_500, progress(), at(100)).kind, "working");
  const settled = run(runtime, oco, 1_500, progress({ c1: { qty: 100, price: 100 } }), at(100));
  assertEquals(settled, { kind: "ended", reason: "complete", note: "filled" });
});

// ── BRACKET ──────────────────────────────────────────────────────────────────

test("[bracket] exit prices sit either side of the average entry", () => {
  const buy = exitPrices(100, "BUY", 100, 50);
  assertEquals([buy.takeProfit.toFixed(2), buy.stopLoss.toFixed(2)], ["101.00", "99.50"]);
  const sell = exitPrices(100, "SELL", 100, 50);
  assertEquals([sell.takeProfit.toFixed(2), sell.stopLoss.toFixed(2)], ["99.00", "100.50"]);
});

/** A bracket whose entry child `e1` has filled `qty` at 100. */
const entered = (qty: number, extra: Partial<LegRuntime> = {}) => {
  const runtime: LegRuntime = {
    ...startLegRuntime(order(), { takeProfitBps: 100, stopLossBps: 50 }, bracket),
    childLegs: { e1: ENTRY, ...extra.childLegs },
    childCount: 1,
    ...extra,
  };
  return { runtime, fills: { e1: { qty, price: 100 } } };
};

test("[bracket] the filled entry is protected only once an exit price is reached", () => {
  const { runtime, fills } = entered(100);
  assertEquals(children(run(runtime, bracket, 1_000, progress(fills), at(100.2))), []);

  const profit = children(run(runtime, bracket, 1_000, progress(fills), at(101.05)));
  assertEquals(
    profit.map((c) => [c.leg, c.side, c.quantity, c.limitPrice]),
    [[TAKE_PROFIT, "SELL", 100, 101]]
  );
  const loss = children(run(runtime, bracket, 1_000, progress(fills), at(99.4)));
  assertEquals(
    loss.map((c) => [c.leg, c.side, c.quantity, c.limitPrice]),
    [[STOP_LOSS, "SELL", 100, undefined]]
  );
});

test("[bracket] a partial entry keeps working and protects what has filled", () => {
  const { runtime, fills } = entered(40);
  const sent = children(run(runtime, bracket, 1_000, progress(fills), at(101.05)));
  assertEquals(
    sent.map((c) => [c.leg, c.quantity]),
    [
      [ENTRY, 60],
      [TAKE_PROFIT, 40],
    ]
  );
});

test("[bracket] a fill on one exit shrinks the other and stops the entry", () => {
  const { runtime } = entered(40, { childLegs: { e1: ENTRY, t1: TAKE_PROFIT }, childCount: 2 });
  const p = progress({ e1: { qty: 40, price: 100 }, t1: { qty: 15, price: 101 } });
  const sent = children(run(runtime, bracket, 1_000, p, at(99.4)));
  assertEquals(
    sent.map((c) => [c.leg, c.quantity]),
    [[STOP_LOSS, 25]]
  );
});

test("[bracket] ends complete once every entered share has exited", () => {
  const { runtime } = entered(100, { childLegs: { e1: ENTRY, s1: STOP_LOSS }, childCount: 2 });
  const p = progress({ e1: { qty: 100, price: 100 }, s1: { qty: 100, price: 99.4 } });
  const step1 = run(runtime, bracket, 1_000, p, at(99.4));
  assertEquals(runtimeOf(step1).end?.reason, "complete");
  assertEquals(run(runtimeOf(step1), bracket, 1_100, p, at(99.4)).kind, "ended");
});

// ── OCO ──────────────────────────────────────────────────────────────────────

const ocoOrder = order({ strategy: "OCO", side: "SELL", limitPrice: 110 });
const stopParams = { secondType: "STOP", secondPrice: 95 };

test("[oco] nothing is sent until one leg's price is reached", () => {
  const runtime = startLegRuntime(ocoOrder, stopParams, oco);
  assertEquals(children(run(runtime, oco, 1_000, progress(), at(100))), []);
});

test("[oco] the limit leg sends at its price once the market reaches it", () => {
  const runtime = startLegRuntime(ocoOrder, stopParams, oco);
  const sent = children(run(runtime, oco, 1_000, progress(), at(110.05)));
  assertEquals(
    sent.map((c) => [c.leg, c.side, c.quantity, c.limitPrice]),
    [[FIRST, "SELL", 100, 110]]
  );
});

test("[oco] the stop leg sends at the market once the mid trades through it", () => {
  const runtime = startLegRuntime(ocoOrder, stopParams, oco);
  const sent = children(run(runtime, oco, 1_000, progress(), at(94.9)));
  assertEquals(
    sent.map((c) => [c.leg, c.quantity, c.limitPrice]),
    [[SECOND, 100, undefined]]
  );
});

test("[oco] a limit second leg sends at its own price", () => {
  const runtime = startLegRuntime(
    order({ strategy: "OCO", side: "BUY", limitPrice: 95 }),
    { secondType: "LIMIT", secondPrice: 97 },
    oco
  );
  const sent = children(run(runtime, oco, 1_000, progress(), at(96.9)));
  assertEquals(
    sent.map((c) => [c.leg, c.limitPrice]),
    [[SECOND, 97]]
  );
});

test("[oco] once a leg has filled, the other is never sent", () => {
  const runtime: LegRuntime = {
    ...startLegRuntime(ocoOrder, stopParams, oco),
    childLegs: { s1: SECOND },
    childCount: 1,
  };
  const p = progress({ s1: { qty: 30, price: 94.9 } });
  // Price back up at the limit: the first leg is cancelled, so nothing goes.
  assertEquals(children(run(runtime, oco, 1_000, p, at(110.05))), []);
  const more = children(run(runtime, oco, 1_000, p, at(94.5)));
  assertEquals(
    more.map((c) => [c.leg, c.quantity]),
    [[SECOND, 70]]
  );
});

test("[oco] ends complete once the quantity has filled, and stops without a limit price", () => {
  const runtime: LegRuntime = {
    ...startLegRuntime(ocoOrder, stopParams, oco),
    childLegs: { f1: FIRST },
    childCount: 1,
  };
  const done = run(runtime, oco, 1_000, progress({ f1: { qty: 100, price: 110 } }), at(110));
  assertEquals(runtimeOf(done).end?.reason, "complete");

  const noLimit = startLegRuntime(order({ strategy: "OCO", limitPrice: undefined }), {}, oco);
  assertEquals(runtimeOf(run(noLimit, oco, 1_000, progress(), at(100))).end?.reason, "stopped");
});

// ── Journal ──────────────────────────────────────────────────────────────────

test("[legs] journal progress reports each child's fills", () => {
  const summary = summariseFills(
    "ord-1",
    [
      ["c1", 30, 100, "orders.filled", "BUY"],
      ["c1", 10, 102, "orders.filled", "BUY"],
    ],
    [
      ["c1", 40],
      ["c2", 25],
    ]
  );
  assertEquals(summary.children, {
    c1: { qty: 40, fillQty: 40, notional: 4_020 },
    c2: { qty: 25, fillQty: 0, notional: 0 },
  });
});

test("[legs] a bracket stays working through its fills and shows filled once complete", () => {
  const submitted = [
    "o1",
    "orders.submitted",
    new Date(0),
    "AAPL",
    "BUY",
    "100",
    "100.5",
    "BRACKET",
    "u1",
    null,
    { clientOrderId: "c1", expiresAt: 600 },
  ];
  const fills = [
    ["o1", "orders.filled", new Date(1_000), null, null, null, "100", "e1", "100"],
    ["o1", "orders.filled", new Date(2_000), null, null, null, "100", "t1", "101"],
  ];
  const [open] = reconstructOrdersFromRows([submitted], fills);
  assertEquals(open.status, "working");
  assertEquals(open.filled, 200);

  const end = (reason?: string) => [
    "o1",
    "orders.expired",
    new Date(3_000),
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    reason ? { reason } : {},
  ];
  assertEquals(reconstructOrdersFromRows([submitted, end("complete")], fills)[0].status, "filled");
  assertEquals(reconstructOrdersFromRows([submitted, end()], fills)[0].status, "expired");
});
