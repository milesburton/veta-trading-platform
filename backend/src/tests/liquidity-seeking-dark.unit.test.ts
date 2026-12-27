import { test } from "#veta/test";
import { assert, assertEquals, assertExists } from "#veta/test-assert";
import { NO_SIDE_FILLS, type OrderProgress, settleInFlight } from "../algo/fill-progress.ts";
import {
  EMPTY_MARKET,
  type MarketContext,
  type Quote,
  type WorkingOrder,
} from "../algo/host/plugin.ts";
import {
  darkProbe,
  type LiquiditySeekingState,
  liquiditySeekingPlugin,
} from "../algo/host/plugins/liquidity-seeking.ts";
import { EMPTY_SIGNALS } from "../algo/host/signals.ts";
import { type OrderRuntime, startRuntime, step } from "../algo/host/step.ts";

const quote: Quote = { bid: 99.9, ask: 100.1, mid: 100 };
const depth: MarketContext = {
  ...EMPTY_MARKET,
  phase: "CONTINUOUS",
  asks: [{ price: 100.03, size: 400 }],
};

const order: WorkingOrder = {
  orderId: "ord-1",
  strategy: "LIQUIDITY_SEEKING",
  asset: "AAPL",
  side: "BUY",
  quantity: 2_000,
  receivedAt: 0,
  expiresAt: 300_000,
};

const progress = (overrides: Partial<OrderProgress> = {}): OrderProgress => ({
  orderId: "ord-1",
  filledQty: 0,
  avgFillPrice: 0,
  filledChildIds: [],
  doneChildIds: [],
  sides: NO_SIDE_FILLS,
  children: {},
  ...overrides,
});

const decide = (
  params: Record<string, number>,
  state: LiquiditySeekingState = {},
  now = 0,
  remaining = 2_000
) =>
  liquiditySeekingPlugin.decide({
    order,
    params,
    quote,
    market: depth,
    signals: EMPTY_SIGNALS,
    filledQty: order.quantity - remaining,
    remaining,
    now,
    state,
  });

test("[liquidity-seeking] probes the dark pool with the whole remainder before taking lit size", () => {
  const first = decide({});
  assert(first.action === "send");
  assertEquals([first.quantity, first.limitPrice], [2_000, 100.05]);
  assertEquals(first.dark, { restMs: 5_000, minQty: 500 });
  assertEquals(first.state, { lastProbeAt: 0 });
});

test("[liquidity-seeking] takes lit liquidity between probes and probes again after the retry", () => {
  const between = decide({}, { lastProbeAt: 0 }, 6_000);
  assert(between.action === "send");
  assertEquals([between.quantity, between.dark], [200, undefined]);
  const again = decide({}, { lastProbeAt: 0 }, 30_000);
  assert(again.action === "send");
  assertExists(again.dark);
});

test("[liquidity-seeking] skips the dark pool when switched off or too little is left", () => {
  assertEquals(darkProbe({ darkProbeSeconds: 0 }, 2_000, {}, 0), null);
  assertEquals(darkProbe({ darkMinQty: 5_000 }, 2_000, {}, 0), null);
  assertEquals(darkProbe({ darkProbeSeconds: 2, darkMinQty: 100 }, 2_000, {}, 0), {
    restMs: 2_000,
    minQty: 100,
  });
  assertEquals(darkProbe({ darkRetrySeconds: 10 }, 2_000, { lastProbeAt: 0 }, 9_999), null);
});

const runtime = (): OrderRuntime =>
  startRuntime(order, {}, liquiditySeekingPlugin, quote) as OrderRuntime;

const stepAt = (current: OrderRuntime, at: number, overrides: Partial<OrderProgress> = {}) =>
  step(current, liquiditySeekingPlugin, progress(overrides), quote, 1_000_000, at, depth);

test("[liquidity-seeking] the host sends the probe as a dark child and holds it until done", () => {
  const sent = stepAt(runtime(), 1_000);
  assert(sent.kind === "working");
  assertExists(sent.child);
  assertEquals(sent.child.dark, { expiresAt: 6_000, minQty: 500 });
  assertEquals(sent.runtime.inFlight?.restsUntil, 6_000);

  const childId = sent.child.childId;
  const partly = stepAt(sent.runtime, 4_500, { filledQty: 800, filledChildIds: [childId] });
  assert(partly.kind === "working");
  assertEquals([partly.child, partly.runtime.inFlight?.childId], [undefined, childId]);

  const done = stepAt(sent.runtime, 4_500, {
    filledQty: 800,
    filledChildIds: [childId],
    doneChildIds: [childId],
  });
  assert(done.kind === "working");
  assertExists(done.child);
  assertEquals([done.child.quantity, done.child.dark], [200, undefined], "then lit, 50% of 400");
});

test("[liquidity-seeking] a dark child with no done record is released after its expiry", () => {
  const inFlight = { childId: "c1", quantity: 2_000, sentAt: 0, restsUntil: 5_000 };
  assertEquals(settleInFlight(inFlight, progress(), 7_999), inFlight);
  assertEquals(settleInFlight(inFlight, progress(), 8_000), null);
  const lit = { childId: "c2", quantity: 100, sentAt: 0 };
  assertEquals(settleInFlight(lit, progress({ filledChildIds: ["c2"] }), 100), null);
  assertEquals(settleInFlight(lit, progress(), 3_000), null);
});

test("[liquidity-seeking] a dark probe without a limit price goes lit", () => {
  const plugin = {
    ...liquiditySeekingPlugin,
    decide: () => ({
      action: "send" as const,
      quantity: 500,
      dark: { restMs: 5_000, minQty: 1 },
      state: {},
    }),
  };
  const result = step(runtime(), plugin, progress(), quote, 1_000_000, 1_000, depth);
  assert(result.kind === "working");
  assertEquals(result.child?.dark, undefined);
  assertEquals(result.runtime.inFlight?.restsUntil, undefined);
});
