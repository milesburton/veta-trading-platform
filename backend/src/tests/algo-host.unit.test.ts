import {
  checkPluginParams,
  defaultPluginParams,
  isPluginStrategy,
  PLUGIN_ALGO_CATALOGUE,
} from "#veta/algo-catalogue";
import { ALGO_REGISTRY, algoIdentifiers } from "#veta/algo-registry";
import { PLUGIN_STRATEGIES } from "#veta/primitives";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { OrderProgress } from "../algo/fill-progress.ts";
import {
  EMPTY_MARKET,
  type MarketContext,
  marketContextFor,
  quoteFor,
  type Quote,
  type WorkingOrder,
} from "../algo/host/plugin.ts";
import { walkFraction } from "../algo/host/plugins/adaptive.ts";
import { closeTargetFraction } from "../algo/host/plugins/close.ts";
import { PLUGINS } from "../algo/host/plugins/index.ts";
import { rungPrice, rungsReached } from "../algo/host/plugins/ladder.ts";
import { availableWithin } from "../algo/host/plugins/liquidity-seeking.ts";
import { openTargetFraction } from "../algo/host/plugins/open.ts";
import { stopTriggered } from "../algo/host/plugins/stop.ts";
import { trail } from "../algo/host/plugins/trailing-stop.ts";
import { dueQty } from "../algo/host/schedule.ts";
import { childLimit, type OrderRuntime, startRuntime, step } from "../algo/host/step.ts";
import { StrategySchema } from "../schemas/primitives.ts";

const quote: Quote = { bid: 99.9, ask: 100.1, mid: 100 };

const progress = (overrides: Partial<OrderProgress> = {}): OrderProgress => ({
  orderId: "ord-1",
  filledQty: 0,
  avgFillPrice: 0,
  filledChildIds: [],
  doneChildIds: [],
  ...overrides,
});

const order = (overrides: Partial<WorkingOrder> = {}): WorkingOrder => ({
  orderId: "ord-1",
  strategy: "PEG",
  asset: "AAPL",
  side: "BUY",
  quantity: 1_000,
  receivedAt: 0,
  expiresAt: 300_000,
  ...overrides,
});

const runtimeFor = (o: WorkingOrder, params: Record<string, number | string>): OrderRuntime =>
  startRuntime(o, params, PLUGINS[o.strategy], quote);

// ── Catalogue and registration ───────────────────────────────────────────────

test("every plugin strategy has a catalogue entry, a plugin, a registry entry and a schema value", () => {
  for (const strategy of PLUGIN_STRATEGIES) {
    assertEquals(PLUGIN_ALGO_CATALOGUE[strategy].strategy, strategy);
    assertEquals(PLUGINS[strategy].strategy, strategy);
    assert(ALGO_REGISTRY[strategy].algoId.startsWith("VETA-"));
    assert(StrategySchema.safeParse(strategy).success);
  }
  assertEquals(algoIdentifiers("TRAILING_STOP").algoId, "VETA-TRAILING-STOP");
});

test("isPluginStrategy accepts plugin strategies only", () => {
  assert(isPluginStrategy("PEG"));
  assert(!isPluginStrategy("TWAP"));
  assert(!isPluginStrategy(undefined));
});

test("defaults pass validation for strategies without required inputs", () => {
  for (const strategy of ["PEG", "TRAILING_STOP", "ADAPTIVE"] as const) {
    const check = checkPluginParams(strategy, defaultPluginParams(strategy));
    assert(check.ok, `${strategy} defaults should validate`);
  }
});

test("checkPluginParams fills choice defaults, coerces numeric strings and drops blank optionals", () => {
  const check = checkPluginParams("TRAILING_STOP", { trailBps: "150", activationPrice: "" });
  assert(check.ok);
  if (check.ok) assertEquals(check.values, { trailBps: 150 });
  const peg = checkPluginParams("PEG", { offsetBps: 2, repriceSecs: 5 });
  assert(peg.ok);
  if (peg.ok) assertEquals(peg.values.pegType, "MID");
});

test("checkPluginParams reports missing, out-of-range and unknown values", () => {
  const stop = checkPluginParams("STOP", { limitOffsetBps: 0 });
  assert(!stop.ok);
  if (!stop.ok) assertEquals(stop.errors, ["Stop price: required"]);
  const peg = checkPluginParams("PEG", { pegType: "LAST", offsetBps: 900, repriceSecs: "x" });
  assert(!peg.ok);
  if (!peg.ok) assertEquals(peg.errors.length, 3);
});

// ── Quotes and limits ────────────────────────────────────────────────────────

test("quoteFor takes the best bid and ask across venues", () => {
  const book = (bid: number, ask: number) => ({
    bids: [{ price: bid, size: 100 }],
    asks: [{ price: ask, size: 100 }],
    mid: (bid + ask) / 2,
    ts: 0,
  });
  const q = quoteFor(
    {
      prices: { AAPL: 100 },
      venueBooks: { XNAS: { AAPL: book(99.8, 100.3) }, ARCX: { AAPL: book(99.9, 100.2) } },
    },
    "AAPL"
  );
  assertEquals(q?.bid, 99.9);
  assertEquals(q?.ask, 100.2);
  assertEquals(Number(q?.mid.toFixed(4)), 100.05);
});

test("quoteFor falls back to the last price with a notional spread, or null without one", () => {
  const q = quoteFor({ prices: { AAPL: 100 } }, "AAPL");
  assertEquals(q?.mid, 100);
  assert(q !== null && q.bid < 100 && q.ask > 100);
  assertEquals(quoteFor({ prices: {} }, "AAPL"), null);
});

test("childLimit never prices beyond the parent's limit", () => {
  assertEquals(childLimit(order({ limitPrice: 100 }), 101), 100);
  assertEquals(childLimit(order({ limitPrice: 100 }), 99.5), 99.5);
  assertEquals(childLimit(order({ side: "SELL", limitPrice: 100 }), 99), 100);
  assertEquals(childLimit(order({ limitPrice: 100 }), undefined), 100);
  assertEquals(childLimit(order(), undefined), undefined);
});

// ── Host step ────────────────────────────────────────────────────────────────

test("step sends a capped child and then waits while it is in flight", () => {
  const rt = runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 });
  const first = step(rt, PLUGINS.PEG, progress(), quote, 300, 10_000);
  assertEquals(first.kind, "working");
  if (first.kind !== "working" || !first.child) throw new Error("expected a child");
  assertEquals(first.child.quantity, 300);
  assertEquals(first.child.childId, "ord-1-peg-1");
  assertEquals(first.child.limitPrice, 100);

  const second = step(first.runtime, PLUGINS.PEG, progress(), quote, 300, 12_000);
  assert(second.kind === "working" && second.child === undefined);
});

test("step frees the in-flight child once it is filled and sends the rest", () => {
  const rt = runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 });
  const first = step(rt, PLUGINS.PEG, progress(), quote, 300, 10_000);
  if (first.kind !== "working") throw new Error("expected working");
  const next = step(
    first.runtime,
    PLUGINS.PEG,
    progress({ filledQty: 300, filledChildIds: ["ord-1-peg-1"] }),
    quote,
    10_000,
    12_000
  );
  assert(next.kind === "working" && next.child !== undefined);
  if (next.kind === "working" && next.child) {
    assertEquals(next.child.quantity, 700);
    assertEquals(next.child.childId, "ord-1-peg-2");
  }
});

test("step completes, expires, and waits without the journal or a price", () => {
  const rt = runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 });
  assertEquals(
    step(rt, PLUGINS.PEG, progress({ filledQty: 1_000 }), quote, 100, 1_000).kind,
    "complete"
  );
  assertEquals(step(rt, PLUGINS.PEG, progress(), quote, 100, 300_000).kind, "expired");
  const blind = step(rt, PLUGINS.PEG, null, quote, 100, 1_000);
  assert(blind.kind === "working" && blind.child === undefined);
  const noPrice = step(rt, PLUGINS.PEG, progress(), null, 100, 1_000);
  assert(noPrice.kind === "working" && noPrice.child === undefined);
});

test("step respects the plugin's minimum interval", () => {
  const rt = {
    ...runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 }),
    lastDecisionAt: 10_000,
  };
  const early = step(rt, PLUGINS.PEG, progress(), quote, 100, 10_500);
  assert(early.kind === "working" && early.child === undefined);
});

// ── Plugins ──────────────────────────────────────────────────────────────────

test("PEG prices from the chosen reference, offset passively", () => {
  const send = (pegType: string, side: "BUY" | "SELL") => {
    const o = order({ side });
    const d = PLUGINS.PEG.decide({
      order: o,
      params: { pegType, offsetBps: 10, repriceSecs: 5 },
      quote,
      market: EMPTY_MARKET,
      filledQty: 0,
      remaining: 100,
      now: 0,
      state: { lastSentAt: null },
    });
    return d.action === "send" ? Number(d.limitPrice?.toFixed(4)) : null;
  };
  assertEquals(send("PRIMARY", "BUY"), 99.8001);
  assertEquals(send("MARKET", "BUY"), 99.9999);
  assertEquals(send("MID", "SELL"), 100.1);
});

test("STOP waits for the market to trade through the stop, then stays triggered", () => {
  assert(!stopTriggered(quote, "BUY", 101));
  assert(stopTriggered({ bid: 100.9, ask: 101.1, mid: 101 }, "BUY", 101));
  assert(stopTriggered({ bid: 98.9, ask: 99.1, mid: 99 }, "SELL", 99.5));

  const params = { stopPrice: 101, limitOffsetBps: 50 };
  const input = {
    order: order({ strategy: "STOP" }),
    params,
    market: EMPTY_MARKET,
    filledQty: 0,
    remaining: 500,
    now: 5,
  };
  const waiting = PLUGINS.STOP.decide({ ...input, quote, state: { triggeredAt: null } });
  assertEquals(waiting.action, "wait");
  const fired = PLUGINS.STOP.decide({
    ...input,
    quote: { bid: 101, ask: 101.2, mid: 101.1 },
    state: { triggeredAt: null },
  });
  assert(fired.action === "send");
  if (fired.action === "send") assertEquals(Number(fired.limitPrice?.toFixed(4)), 101.505);
  // Once triggered it keeps working even if the price falls back.
  const after = PLUGINS.STOP.decide({ ...input, quote, state: fired.state });
  assertEquals(after.action, "send");
});

test("TRAILING_STOP follows the high for a sell and triggers on the reversal", () => {
  let s = { extreme: null as number | null, triggered: false };
  for (const mid of [100, 102, 105, 104]) s = trail(s, mid, "SELL", 200, undefined);
  assertEquals(s, { extreme: 105, triggered: false });
  s = trail(s, 102.8, "SELL", 200, undefined);
  assert(s.triggered);
});

test("TRAILING_STOP waits for its activation price", () => {
  const s = trail({ extreme: null, triggered: false }, 99, "SELL", 100, 101);
  assertEquals(s.extreme, null);
  const active = trail(s, 101.5, "SELL", 100, 101);
  assertEquals(active.extreme, 101.5);
  const buy = trail({ extreme: null, triggered: false }, 100, "BUY", 100, undefined);
  assert(trail(buy, 101.1, "BUY", 100, undefined).triggered);
});

test("ADAPTIVE walks further with time, urgency and a shortfall in fills", () => {
  assertEquals(walkFraction(0, 50, 0), 0);
  assertEquals(walkFraction(0.5, 50, 0.5), 0.5);
  assert(walkFraction(0.5, 100, 1) > walkFraction(0.5, 50, 1));
  assert(walkFraction(0.5, 50, 0) > walkFraction(0.5, 50, 0.5));
  assertEquals(walkFraction(2, 100, 0), 1);
});

test("ADAPTIVE starts passive and ends at the far side", () => {
  const o = order({ strategy: "ADAPTIVE", receivedAt: 0, expiresAt: 100_000 });
  const decide = (now: number) =>
    PLUGINS.ADAPTIVE.decide({
      order: o,
      params: { urgency: 50, startOffsetBps: 10 },
      quote,
      market: EMPTY_MARKET,
      filledQty: 0,
      remaining: 1_000,
      now,
      state: { lastSentAt: null },
    });
  const early = decide(0);
  const late = decide(100_000);
  assert(early.action === "send" && late.action === "send");
  if (early.action === "send" && late.action === "send") {
    assertEquals(early.quantity, 100);
    assertEquals(Number(early.limitPrice?.toFixed(2)), 99.9);
    assertEquals(Number(late.limitPrice?.toFixed(4)), quote.ask);
  }
});

// ── Second batch: CLOSE, OPEN, LIQUIDITY_SEEKING, LADDER ─────────────────────

const market = (overrides: Partial<MarketContext> = {}): MarketContext => ({
  ...EMPTY_MARKET,
  phase: "CONTINUOUS",
  ...overrides,
});

const decideWith = (
  strategy: WorkingOrder["strategy"],
  params: Record<string, number | string>,
  overrides: { market?: MarketContext; filledQty?: number; quote?: Quote; state?: unknown } = {}
) => {
  const o = order({ strategy });
  const plugin = PLUGINS[strategy];
  const filledQty = overrides.filledQty ?? 0;
  return plugin.decide({
    order: o,
    params,
    quote: overrides.quote ?? quote,
    market: overrides.market ?? market(),
    filledQty,
    remaining: o.quantity - filledQty,
    now: 0,
    state: overrides.state ?? plugin.initialState(o, params, quote, 0),
  });
};

test("dueQty is what remains to reach the target fraction", () => {
  assertEquals(dueQty(1_000, 0.25, 100), 150);
  assertEquals(dueQty(1_000, 0.1, 300), 0);
  assertEquals(dueQty(1_000, 2, 0), 1_000);
});

test("marketContextFor aggregates venue depth best first", () => {
  const book = (bid: number, ask: number, size: number) => ({
    bids: [{ price: bid, size }],
    asks: [{ price: ask, size }],
    mid: (bid + ask) / 2,
    ts: 0,
  });
  const ctx = marketContextFor(
    {
      marketMinute: 42,
      sessionPhase: "CONTINUOUS",
      venueBooks: { A: { AAPL: book(99.8, 100.3, 10) }, B: { AAPL: book(99.9, 100.2, 20) } },
    },
    "AAPL"
  );
  assertEquals(ctx.minute, 42);
  assertEquals(
    ctx.asks.map((l) => l.price),
    [100.2, 100.3]
  );
  assertEquals(
    ctx.bids.map((l) => l.price),
    [99.9, 99.8]
  );
});

test("CLOSE waits until its window, ramps to the close and sends the rest in the auction", () => {
  assertEquals(closeTargetFraction(300, 30), 0);
  assertEquals(closeTargetFraction(365, 30), 0.5);
  assertEquals(closeTargetFraction(380, 30), 1);
  assertEquals(
    decideWith("CLOSE", { windowMinutes: 30 }, { market: market({ minute: 300 }) }).action,
    "wait"
  );
  const mid = decideWith(
    "CLOSE",
    { windowMinutes: 30 },
    { market: market({ minute: 365 }), filledQty: 200 }
  );
  assert(mid.action === "send");
  if (mid.action === "send") {
    assertEquals(mid.quantity, 300);
    assertEquals(mid.limitPrice, quote.ask);
  }
  const auction = decideWith(
    "CLOSE",
    { windowMinutes: 30 },
    {
      market: market({ phase: "CLOSING_AUCTION", minute: 382 }),
      filledQty: 900,
    }
  );
  assert(auction.action === "send" && auction.quantity === 100);
  assertEquals(
    decideWith("CLOSE", { windowMinutes: 30 }, { market: market({ phase: "CLOSED", minute: 386 }) })
      .action,
    "wait"
  );
});

test("OPEN sends its opening share at once, then front-loads the remainder", () => {
  assertEquals(openTargetFraction(0, 30, 30), 0.3);
  assertEquals(Number(openTargetFraction(30, 30, 30).toFixed(6)), 1);
  assert(openTargetFraction(10, 30, 30) > 0.3 + 0.7 / 3);
  const first = decideWith(
    "OPEN",
    { openingPct: 30, completionMinutes: 30 },
    { market: market({ minute: 12 }) }
  );
  assert(first.action === "send" && first.quantity === 300);
  assertEquals((first.state as { startMinute: number }).startMinute, 12);
  const waitingAuction = decideWith(
    "OPEN",
    { openingPct: 30, completionMinutes: 30 },
    {
      market: market({ phase: "OPENING_AUCTION", minute: 7 }),
    }
  );
  assertEquals(waitingAuction.action, "wait");
});

test("LIQUIDITY_SEEKING takes a share of displayed size within tolerance, ignoring slivers", () => {
  const depth = market({
    asks: [
      { price: 100.03, size: 400 },
      { price: 100.2, size: 5_000 },
    ],
  });
  assertEquals(availableWithin(depth, "BUY", 100.05), 400);
  const take = decideWith(
    "LIQUIDITY_SEEKING",
    { maxTakePct: 50, minFillQty: 100, toleranceBps: 5 },
    { market: depth }
  );
  assert(take.action === "send" && take.quantity === 200);
  const sliver = decideWith(
    "LIQUIDITY_SEEKING",
    { maxTakePct: 50, minFillQty: 300, toleranceBps: 5 },
    { market: depth }
  );
  assertEquals(sliver.action, "wait");
});

test("LADDER fills the first rung on arrival and deeper rungs as the market reaches them", () => {
  const params = { levels: 4, spacingBps: 100 };
  const first = decideWith("LADDER", params);
  assert(first.action === "send" && first.quantity === 250);
  if (first.action === "send") assertEquals(first.limitPrice, quote.ask);
  const anchor = (first.state as { anchor: number }).anchor;
  assertEquals(anchor, quote.ask);

  // Market falls two rungs: rungs 2 and 3 are due once rung 1 is filled.
  const lower = rungPrice(anchor, 2, 100, "BUY");
  const dip = { bid: lower - 0.1, ask: lower, mid: lower - 0.05 };
  assertEquals(rungsReached(dip.ask, anchor, 4, 100, "BUY"), 3);
  const second = decideWith("LADDER", params, { quote: dip, filledQty: 250, state: first.state });
  assert(second.action === "send" && second.quantity === 500);
});

test("LADDER moves when the market runs away from the next rung", () => {
  const params = { levels: 4, spacingBps: 100 };
  const up = { bid: 103.9, ask: 104.1, mid: 104 };
  const moved = decideWith("LADDER", params, {
    quote: up,
    filledQty: 250,
    state: { anchor: 100.1 },
  });
  const anchor = (moved.state as { anchor: number }).anchor;
  assertEquals(Number(rungPrice(anchor, 1, 100, "BUY").toFixed(6)), up.ask);
  assert(moved.action === "send" && moved.quantity === 250);
});
