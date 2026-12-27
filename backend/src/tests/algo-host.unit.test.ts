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
import { NO_SIDE_FILLS, type OrderProgress } from "../algo/fill-progress.ts";
import {
  type AlgoPlugin,
  EMPTY_MARKET,
  type MarketContext,
  marketContextFor,
  quoteFor,
  type Quote,
  type WorkingOrder,
} from "../algo/host/plugin.ts";
import { walkFraction } from "../algo/host/plugins/adaptive.ts";
import { breakoutLevel } from "../algo/host/plugins/breakout.ts";
import { closeTargetFraction } from "../algo/host/plugins/close.ts";
import { eventDecision } from "../algo/host/plugins/event-driven.ts";
import { isLegPlugin, isQuotingPlugin, PLUGINS } from "../algo/host/plugins/index.ts";
import { rungPrice, rungsReached } from "../algo/host/plugins/ladder.ts";
import { availableWithin } from "../algo/host/plugins/liquidity-seeking.ts";
import { stretchedInFavour } from "../algo/host/plugins/mean-reversion.ts";
import { openTargetFraction } from "../algo/host/plugins/open.ts";
import { paceFor } from "../algo/host/plugins/sentiment.ts";
import { stopTriggered } from "../algo/host/plugins/stop.ts";
import { trail } from "../algo/host/plugins/trailing-stop.ts";
import { catchUpQty, favourableToVwap } from "../algo/host/plugins/vwap-reversion.ts";
import { dueQty, elapsedFraction, participationQty } from "../algo/host/schedule.ts";
import {
  createCandleReader,
  MarketAdapterEventSchema,
  NewsEventSchema,
  recordAdapterEvent,
  recordNewsEvent,
} from "../algo/host/signal-feeds.ts";
import {
  createSignalStore,
  currentSession,
  decayedSentiment,
  EMPTY_SIGNALS,
  eventWithin,
  type PricePoint,
  pointsFromCandles,
  priceRange,
  sampleWeights,
  type SignalContext,
  sessionVwap,
  zScore,
} from "../algo/host/signals.ts";
import { childLimit, type OrderRuntime, startRuntime, step } from "../algo/host/step.ts";
import { StrategySchema } from "../schemas/primitives.ts";

const quote: Quote = { bid: 99.9, ask: 100.1, mid: 100 };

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

/** The slicing plugin for `strategy`; quoting and linked-leg plugins have their own tests. */
const slicing = (strategy: WorkingOrder["strategy"]): AlgoPlugin<unknown> => {
  const plugin = PLUGINS[strategy];
  if (isQuotingPlugin(plugin) || isLegPlugin(plugin)) {
    throw new Error(`${strategy} is not a slicing plugin`);
  }
  return plugin;
};

const runtimeFor = (o: WorkingOrder, params: Record<string, number | string>): OrderRuntime =>
  startRuntime(o, params, slicing(o.strategy), quote);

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
  const first = step(rt, slicing("PEG"), progress(), quote, 300, 10_000);
  assertEquals(first.kind, "working");
  if (first.kind !== "working" || !first.child) throw new Error("expected a child");
  assertEquals(first.child.quantity, 300);
  assertEquals(first.child.childId, "ord-1-peg-1");
  assertEquals(first.child.limitPrice, 100);

  const second = step(first.runtime, slicing("PEG"), progress(), quote, 300, 12_000);
  assert(second.kind === "working" && second.child === undefined);
});

test("step frees the in-flight child once it is filled and sends the rest", () => {
  const rt = runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 });
  const first = step(rt, slicing("PEG"), progress(), quote, 300, 10_000);
  if (first.kind !== "working") throw new Error("expected working");
  const next = step(
    first.runtime,
    slicing("PEG"),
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
    step(rt, slicing("PEG"), progress({ filledQty: 1_000 }), quote, 100, 1_000).kind,
    "complete"
  );
  assertEquals(step(rt, slicing("PEG"), progress(), quote, 100, 300_000).kind, "expired");
  const blind = step(rt, slicing("PEG"), null, quote, 100, 1_000);
  assert(blind.kind === "working" && blind.child === undefined);
  const noPrice = step(rt, slicing("PEG"), progress(), null, 100, 1_000);
  assert(noPrice.kind === "working" && noPrice.child === undefined);
});

test("step respects the plugin's minimum interval", () => {
  const rt = {
    ...runtimeFor(order(), { pegType: "MID", offsetBps: 0, repriceSecs: 1 }),
    lastDecisionAt: 10_000,
  };
  const early = step(rt, slicing("PEG"), progress(), quote, 100, 10_500);
  assert(early.kind === "working" && early.child === undefined);
});

// ── Plugins ──────────────────────────────────────────────────────────────────

test("PEG prices from the chosen reference, offset passively", () => {
  const send = (pegType: string, side: "BUY" | "SELL") => {
    const o = order({ side });
    const d = slicing("PEG").decide({
      order: o,
      params: { pegType, offsetBps: 10, repriceSecs: 5 },
      quote,
      market: EMPTY_MARKET,
      signals: EMPTY_SIGNALS,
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
    signals: EMPTY_SIGNALS,
    filledQty: 0,
    remaining: 500,
    now: 5,
  };
  const waiting = slicing("STOP").decide({ ...input, quote, state: { triggeredAt: null } });
  assertEquals(waiting.action, "wait");
  const fired = slicing("STOP").decide({
    ...input,
    quote: { bid: 101, ask: 101.2, mid: 101.1 },
    state: { triggeredAt: null },
  });
  assert(fired.action === "send");
  if (fired.action === "send") assertEquals(Number(fired.limitPrice?.toFixed(4)), 101.505);
  // Once triggered it keeps working even if the price falls back.
  const after = slicing("STOP").decide({ ...input, quote, state: fired.state });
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
    slicing("ADAPTIVE").decide({
      order: o,
      params: { urgency: 50, startOffsetBps: 10 },
      quote,
      market: EMPTY_MARKET,
      signals: EMPTY_SIGNALS,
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
  overrides: {
    market?: MarketContext;
    signals?: SignalContext;
    filledQty?: number;
    quote?: Quote;
    state?: unknown;
    now?: number;
    order?: Partial<WorkingOrder>;
  } = {}
) => {
  const o = order({ strategy, ...overrides.order });
  const plugin = slicing(strategy);
  const filledQty = overrides.filledQty ?? 0;
  return plugin.decide({
    order: o,
    params,
    quote: overrides.quote ?? quote,
    market: overrides.market ?? market(),
    signals: overrides.signals ?? EMPTY_SIGNALS,
    filledQty,
    remaining: o.quantity - filledQty,
    now: overrides.now ?? 0,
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

test("LIQUIDITY_SEEKING with no dark probe takes a share of displayed size within tolerance, ignoring slivers", () => {
  const depth = market({
    asks: [
      { price: 100.03, size: 400 },
      { price: 100.2, size: 5_000 },
    ],
  });
  assertEquals(availableWithin(depth, "BUY", 100.05), 400);
  const take = decideWith(
    "LIQUIDITY_SEEKING",
    { maxTakePct: 50, minFillQty: 100, toleranceBps: 5, darkProbeSeconds: 0 },
    { market: depth }
  );
  assert(take.action === "send" && take.quantity === 200);
  const sliver = decideWith(
    "LIQUIDITY_SEEKING",
    { maxTakePct: 50, minFillQty: 300, toleranceBps: 5, darkProbeSeconds: 0 },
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

// ── Third batch: signal plugins ──────────────────────────────────────────────

/** Samples 5 s apart ending at `end`, one per price, all in market minute 100 unless given. */
const series = (
  prices: readonly number[],
  end = 600_000,
  extra: Partial<PricePoint> = {}
): PricePoint[] =>
  prices.map((price, i) => ({
    ts: end - (prices.length - 1 - i) * 5_000,
    price,
    volume: 6_000,
    minute: 100,
    ...extra,
  }));

const signalsWith = (overrides: Partial<SignalContext>): SignalContext => ({
  ...EMPTY_SIGNALS,
  ...overrides,
});

test("zScore needs enough samples and some spread, then measures distance from the mean", () => {
  assertEquals(zScore(series([100, 100, 100]), 600_000, 60_000, 100), null);
  assertEquals(zScore(series(Array(10).fill(100)), 600_000, 60_000, 101), null);
  // Evaluated one interval after the last sample, so every sample stands for 5 s.
  const history = series([99, 101, 99, 101, 99, 101, 99, 101]);
  assertEquals(zScore(history, 605_000, 60_000, 98), -2);
  assertEquals(zScore(history, 605_000, 60_000, 102), 2);
});

test("priceRange leaves out the newest sample so a breakout can clear it", () => {
  const range = priceRange(series([100, 101, 99, 100, 100.5, 100, 105]), 600_000, 60_000);
  assertEquals(range, { high: 101, low: 99 });
  assertEquals(priceRange(series([100, 101]), 600_000, 60_000), null);
});

test("sessionVwap weights by volume and restarts when the market day wraps", () => {
  const yesterday = series([200, 200, 200], 500_000, { minute: 389 });
  const today = [
    ...series([100, 100, 100], 600_000, { minute: 11, volume: 1_000 }),
    ...series([110, 110, 110], 615_000, { minute: 12, volume: 3_000 }),
  ];
  assertEquals(currentSession([...yesterday, ...today]).length, 6);
  assertEquals(sessionVwap([...yesterday, ...today], 620_000), 107.5);
  assertEquals(sessionVwap(series([100, 100], 600_000), 605_000), null);
});

test("samples weigh by the time they stand for, capped at a minute", () => {
  const points = [
    ...series([100], 0),
    ...series([100], 60_000),
    ...series([100, 100], 70_000),
    ...series([100], 400_000),
  ];
  assertEquals(sampleWeights(points, 401_000), [60_000, 5_000, 5_000, 60_000, 1_000]);
});

test("a dense live tail does not outweigh seeded minutes in the moving average", () => {
  // Ten minutes at 100 from candles, then a minute of live samples at 110.
  const seeded = Array.from({ length: 10 }, (_, i) => ({
    ts: (i + 1) * 60_000,
    price: 100,
    volume: 0,
    minute: 0,
  }));
  const live = series(Array(12).fill(110), 660_000 + 55_000);
  const z = zScore([...seeded, ...live], 720_000, 11 * 60_000, 110);
  // Time-weighted, the average is near 100.9, so 110 is well above it.
  assert(z !== null && z > 2);
});

test("candles become end-of-minute samples with the market minute counted back", () => {
  const now = 10 * 60_000 + 30_000;
  const points = pointsFromCandles(
    [
      { time: 9 * 60_000, close: 0, volume: 1 },
      { time: 8 * 60_000, close: 101, volume: 300 },
      { time: 7 * 60_000, close: 100, volume: 200 },
      { time: 10 * 60_000, close: 102, volume: 50 },
    ],
    now,
    1
  );
  // The minute still in progress and the zero close are dropped; the day wraps below minute 0.
  assertEquals(points, [
    { ts: 8 * 60_000, price: 100, volume: 200, minute: 388 },
    { ts: 9 * 60_000, price: 101, volume: 300, minute: 389 },
  ]);
});

test("seeding adds only history older than the live samples", () => {
  const store = createSignalStore({ sampleMs: 5_000, retainMs: 3_600_000 });
  store.recordTick({ prices: { AAPL: 105 }, volumes: {}, marketMinute: 20 }, 600_000);
  store.seed(
    "AAPL",
    [
      { ts: 540_000, price: 100, volume: 10, minute: 19 },
      { ts: 600_000, price: 999, volume: 10, minute: 20 },
    ],
    600_000
  );
  assertEquals(
    store.contextFor("AAPL", 600_000).history.map((p) => p.price),
    [100, 105]
  );
});

test("the candle reader returns [] on errors, bad bodies and timeouts", async () => {
  const reply = (body: unknown, status = 200): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const good = [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 5 }];
  assertEquals((await createCandleReader("http://journal", reply(good))("AAPL", 120)).length, 1);
  assertEquals(await createCandleReader("http://journal", reply({ error: "x" }, 500))("A", 1), []);
  assertEquals(await createCandleReader("http://journal", reply([{ time: "x" }]))("A", 1), []);
  const failing = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  assertEquals(await createCandleReader("http://journal", failing)("A", 1), []);
});

test("decayedSentiment halves each half-life and is clamped to -1..+1", () => {
  const halfLife = 60_000;
  assertEquals(decayedSentiment([{ ts: 0, score: 0.8 }], 60_000, halfLife), 0.4);
  assertEquals(
    decayedSentiment(
      [
        { ts: 0, score: 0.9 },
        { ts: 0, score: 0.9 },
      ],
      0,
      halfLife
    ),
    1
  );
  assertEquals(decayedSentiment([{ ts: 120_000, score: -1 }], 60_000, halfLife), 0);
});

test("eventWithin finds an event either side of now", () => {
  const events = [{ id: "e1", scheduledAt: 1_000_000, impact: "high" as const }];
  assert(eventWithin(events, 900_000, 100_000));
  assert(eventWithin(events, 1_100_000, 100_000));
  assertEquals(eventWithin(events, 800_000, 100_000), undefined);
});

test("the signal store samples on its interval, keeps a bounded window and files news by ticker", () => {
  const store = createSignalStore({ sampleMs: 5_000, retainMs: 20_000 });
  const tick = (price: number, minute = 50) => ({
    prices: { AAPL: price, BAD: 0 },
    volumes: { AAPL: 1_200 },
    marketMinute: minute,
  });
  store.recordTick(tick(100), 0);
  store.recordTick(tick(999), 1_000);
  store.recordTick(tick(101), 5_000);
  assertEquals(
    store.contextFor("AAPL", 5_000).history.map((p) => p.price),
    [100, 101]
  );
  assertEquals(store.contextFor("BAD", 5_000).history, []);
  store.recordTick(tick(102), 30_000);
  assertEquals(
    store.contextFor("AAPL", 30_000).history.map((p) => p.price),
    [102]
  );

  store.recordNews(["AAPL", "AAPL", "MSFT"], 3, 30_000);
  assertEquals(store.contextFor("AAPL", 30_000).news, [{ ts: 30_000, score: 1 }]);
  assertEquals(store.contextFor("MSFT", 30_000).news.length, 1);
  assertEquals(store.contextFor("MSFT", 60_000).news, []);

  store.recordEvent("AAPL", { id: "earn", scheduledAt: 100_000, impact: "high" });
  store.recordEvent("AAPL", { id: "earn", scheduledAt: 200_000, impact: "high" });
  assertEquals(
    store.contextFor("AAPL", 30_000).events.map((e) => e.scheduledAt),
    [200_000]
  );
});

test("news and event messages are validated, and macro events are ignored", () => {
  const store = createSignalStore({ sampleMs: 5_000, retainMs: 600_000 });
  const news = NewsEventSchema.parse({
    id: "n1",
    tickers: ["AAPL"],
    sentimentScore: -0.6,
    publishedAt: 1_000,
    headline: "extra fields are fine",
  });
  recordNewsEvent(store, news);
  assertEquals(store.contextFor("AAPL", 1_000).news, [{ ts: 1_000, score: -0.6 }]);

  assert(!MarketAdapterEventSchema.safeParse({ id: "x", scheduledAt: 1 }).success);
  recordAdapterEvent(
    store,
    MarketAdapterEventSchema.parse({ id: "cpi", scheduledAt: 5_000, impact: "high" })
  );
  recordAdapterEvent(
    store,
    MarketAdapterEventSchema.parse({ id: "q4", ticker: "AAPL", scheduledAt: 5_000, impact: "high" })
  );
  assertEquals(
    store.contextFor("AAPL", 1_000).events.map((e) => e.id),
    ["q4"]
  );
});

test("elapsedFraction and participationQty", () => {
  assertEquals(elapsedFraction({ receivedAt: 0, expiresAt: 100 }, 25), 0.25);
  assertEquals(elapsedFraction({ receivedAt: 0, expiresAt: 100 }, 500), 1);
  assertEquals(elapsedFraction({ receivedAt: 0, expiresAt: 0 }, 0), 1);
  // 10% of 6,000 shares a minute over 5 s is 50 shares.
  assertEquals(participationQty(6_000, 10, 5_000), 50);
});

test("MEAN_REVERSION trades only while the price is stretched in the order's favour", () => {
  const params = { lookbackMinutes: 20, entryZ: 1.5, maxParticipationPct: 10 };
  const history = series([99, 101, 99, 101, 99, 101, 99, 101]);
  const dip = { bid: 97.9, ask: 98.1, mid: 98 };
  const rally = { bid: 101.9, ask: 102.1, mid: 102 };
  assert(stretchedInFavour(-2, 1.5, "BUY") && !stretchedInFavour(-2, 1.5, "SELL"));

  assertEquals(decideWith("MEAN_REVERSION", params, { now: 600_000, quote: dip }).action, "wait");
  const buy = decideWith("MEAN_REVERSION", params, {
    now: 600_000,
    quote: dip,
    signals: signalsWith({ history }),
  });
  assert(buy.action === "send" && buy.quantity === 50 && buy.limitPrice === 98.1);
  const noBuy = decideWith("MEAN_REVERSION", params, {
    now: 600_000,
    quote: rally,
    signals: signalsWith({ history }),
  });
  assertEquals(noBuy.action, "wait");
  const sell = decideWith("MEAN_REVERSION", params, {
    now: 600_000,
    quote: rally,
    signals: signalsWith({ history }),
    order: { side: "SELL" },
  });
  assert(sell.action === "send" && sell.limitPrice === 101.9);
});

test("BREAKOUT trades through the level, stops when it fails and sits out the cooldown", () => {
  const params = { lookbackMinutes: 15, breakoutBps: 10, cooldownSecs: 60 };
  const history = series([100, 100.5, 99.5, 100, 100.2, 100.1, 101]);
  assertEquals(breakoutLevel({ high: 100.5, low: 99.5 }, 10, "BUY"), 100.5 * 1.001);
  const signals = signalsWith({ history });
  const above = { bid: 100.7, ask: 100.8, mid: 100.75 };
  const back = { bid: 100.3, ask: 100.4, mid: 100.35 };

  const inside = decideWith("BREAKOUT", params, { now: 600_000, quote: back, signals });
  assertEquals(inside.action, "wait");
  const broke = decideWith("BREAKOUT", params, { now: 600_000, quote: above, signals });
  assert(broke.action === "send" && broke.quantity === 1_000 && broke.limitPrice === 100.8);

  const failed = decideWith("BREAKOUT", params, {
    now: 601_000,
    quote: back,
    signals,
    state: broke.state,
  });
  assertEquals(failed.action, "wait");
  assertEquals(failed.state, { level: null, cooldownUntil: 661_000 });
  const cooling = decideWith("BREAKOUT", params, {
    now: 602_000,
    quote: above,
    signals,
    state: failed.state,
  });
  assertEquals(cooling.action, "wait");
});

test("VWAP_REVERSION trades below VWAP for a buy and catches up near expiry", () => {
  const params = { marginBps: 5, catchUpMinutes: 1, maxParticipationPct: 10 };
  const history = series([100, 100, 100, 100, 100, 100]);
  const signals = signalsWith({ history });
  assert(favourableToVwap(99.9, 100, 5, "BUY") && !favourableToVwap(99.97, 100, 5, "BUY"));
  assert(favourableToVwap(100.1, 100, 5, "SELL"));
  assertEquals(catchUpQty(600, 60_000, 5_000), 50);
  assertEquals(catchUpQty(600, 4_000, 5_000), 600);

  const cheap = { bid: 99.85, ask: 99.95, mid: 99.9 };
  const buy = decideWith("VWAP_REVERSION", params, { now: 100_000, quote: cheap, signals });
  assert(buy.action === "send" && buy.quantity === 50);
  const atVwap = decideWith("VWAP_REVERSION", params, { now: 100_000, signals });
  assertEquals(atVwap.action, "wait");
  // Order expires at 300 s; with a minute to go it catches up whatever the price.
  const late = decideWith("VWAP_REVERSION", params, { now: 270_000, signals });
  assert(late.action === "send" && late.quantity === 167);
});

test("SENTIMENT paces between the minimum and maximum on favourable news", () => {
  assertEquals(paceFor(1, 2, 20), 20);
  assertEquals(paceFor(-1, 2, 20), 2);
  assertEquals(paceFor(0, 20, 2), 11);
  const params = { minPacePct: 2, maxPacePct: 20, halfLifeMinutes: 10 };
  const good = signalsWith({ news: [{ ts: 60_000, score: 1 }] });

  // A minute at the maximum pace is 20% of 1,000 shares.
  const buy = decideWith("SENTIMENT", params, { now: 60_000, signals: good });
  assert(buy.action === "send" && buy.quantity === 200);
  // The same news is against a sell: 2% a minute.
  const sell = decideWith("SENTIMENT", params, {
    now: 60_000,
    signals: good,
    order: { side: "SELL" },
  });
  assert(sell.action === "send" && sell.quantity === 20);
  // No news: the midpoint, 11%.
  const none = decideWith("SENTIMENT", params, { now: 60_000 });
  assert(none.action === "send" && none.quantity === 110);
});

test("EVENT_DRIVEN keeps to schedule, stands aside around events and reacts to news", () => {
  assertEquals(eventDecision(true, 1, 0.5, "ACCELERATE"), "blackout");
  assertEquals(eventDecision(false, 0.2, 0.5, "ACCELERATE"), "schedule");
  assertEquals(eventDecision(false, 0.8, 0.5, "ACCELERATE"), "accelerate");
  assertEquals(eventDecision(false, -0.8, 0.5, "ACCELERATE"), "hold");
  assertEquals(eventDecision(false, 0.8, 0.5, "HOLD"), "hold");

  const params = { blackoutMinutes: 15, sentimentThreshold: 0.5, onSignal: "ACCELERATE" };
  // A quarter of the way through a 300 s order, the schedule is due 250 shares.
  const onSchedule = decideWith("EVENT_DRIVEN", params, { now: 75_000 });
  assert(onSchedule.action === "send" && onSchedule.quantity === 250);
  const earnings = signalsWith({
    events: [{ id: "q4", scheduledAt: 75_000 + 10 * 60_000, impact: "high" }],
  });
  assertEquals(
    decideWith("EVENT_DRIVEN", params, { now: 75_000, signals: earnings }).action,
    "wait"
  );
  const goodNews = signalsWith({ news: [{ ts: 75_000, score: 0.9 }] });
  const fast = decideWith("EVENT_DRIVEN", params, { now: 75_000, signals: goodNews });
  assert(fast.action === "send" && fast.quantity === 1_000);
  assertEquals(
    decideWith("EVENT_DRIVEN", { ...params, onSignal: "HOLD" }, { now: 75_000, signals: goodNews })
      .action,
    "wait"
  );
});
