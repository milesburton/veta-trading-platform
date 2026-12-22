import { checkPluginParams } from "#veta/algo-catalogue";
import { extraLegs, type LegSpec, pairQuantity, parseLegs } from "#veta/multi-leg";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { NO_SIDE_FILLS, type OrderProgress } from "../algo/fill-progress.ts";
import {
  type LegChild,
  type LegFill,
  type LegPlugin,
  type LegRuntime,
  legStep,
  startLegRuntime,
} from "../algo/host/legs.ts";
import type { Quote, WorkingOrder } from "../algo/host/plugin.ts";
import { basketPlugin } from "../algo/host/plugins/basket.ts";
import { isLegPlugin, PLUGINS } from "../algo/host/plugins/index.ts";
import { pairsPlugin } from "../algo/host/plugins/pairs.ts";
import { balancedOrders, programDone, programLegs } from "../algo/host/program.ts";
import { checkExtraLegs, type ExtraLegDeps } from "../oms/extra-legs.ts";

const pairs = pairsPlugin as LegPlugin<unknown>;
const basket = basketPlugin as LegPlugin<unknown>;
const at = (mid: number): Quote => ({ bid: mid - 0.01, ask: mid + 0.01, mid });
const QUOTES: Record<string, Quote> = { AAPL: at(100), MSFT: at(200), GOOGL: at(50) };

const order = (overrides: Partial<WorkingOrder> = {}): WorkingOrder => ({
  orderId: "ord-1",
  strategy: "PAIRS",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  limitPrice: 101,
  receivedAt: 0,
  expiresAt: 600_000,
  ...overrides,
});

const progress = (fills: Record<string, number> = {}): OrderProgress => ({
  orderId: "ord-1",
  filledQty: Object.values(fills).reduce((a, b) => a + b, 0),
  avgFillPrice: 0,
  filledChildIds: Object.keys(fills),
  doneChildIds: [],
  sides: NO_SIDE_FILLS,
  children: Object.fromEntries(
    Object.entries(fills).map(([id, qty]) => [id, { qty, fillQty: qty, notional: qty * 100 }])
  ),
});

const sent = (result: ReturnType<typeof legStep>): readonly LegChild[] =>
  result.kind === "working" ? result.children : [];

const fill = (qty: number, inFlight = false): LegFill => ({ qty, avgPrice: 100, inFlight });

// ── Leg definitions ──────────────────────────────────────────────────────────

test("[programs] basket legs parse from SYMBOL:SIDE:QUANTITY text", () => {
  assertEquals(parseLegs(" msft:buy:200 ; GOOGL:S:50 "), {
    ok: true,
    legs: [
      { asset: "MSFT", side: "BUY", quantity: 200 },
      { asset: "GOOGL", side: "SELL", quantity: 50 },
    ],
  });
  assertEquals(parseLegs("").ok, false);
  assertEquals(parseLegs("MSFT:HOLD:5"), {
    ok: false,
    error: '"MSFT:HOLD:5": side must be BUY or SELL',
  });
  assertEquals(parseLegs("MSFT:BUY:1.5").ok, false);
  assertEquals(parseLegs("MSFT:BUY:0").ok, false);
  assertEquals(parseLegs("1BAD:BUY:5").ok, false);
  assertEquals(parseLegs("MSFT:CONSTRUCTOR:5").ok, false);
  assertEquals(parseLegs(Array.from({ length: 11 }, () => "MSFT:BUY:1").join(",")).ok, false);
});

test("[programs] a pair's second leg is the opposite side in the hedge ratio", () => {
  assertEquals(pairQuantity(100, 1.5), 150);
  assertEquals(pairQuantity(1, 0.01), 1);
  assertEquals(
    extraLegs("PAIRS", { pairSymbol: "msft", hedgeRatio: 0.5 }, { side: "BUY", quantity: 100 }),
    [{ asset: "MSFT", side: "SELL", quantity: 50 }]
  );
  assertEquals(extraLegs("PAIRS", { pairSymbol: "" }, { side: "BUY", quantity: 100 }), []);
  assertEquals(extraLegs("TWAP", {}, { side: "BUY", quantity: 100 }), []);
});

test("[programs] the catalogue checks symbol and legs parameters", () => {
  assert(isLegPlugin(PLUGINS.PAIRS));
  assert(isLegPlugin(PLUGINS.BASKET));
  const ok = checkPluginParams("PAIRS", { pairSymbol: "msft", hedgeRatio: 1, maxImbalancePct: 10 });
  assertEquals(ok.ok && ok.values.pairSymbol, "MSFT");
  assertEquals(checkPluginParams("PAIRS", { hedgeRatio: 1, maxImbalancePct: 10 }), {
    ok: false,
    errors: ["Second symbol: required"],
  });
  const badLegs = checkPluginParams("BASKET", {
    legs: "MSFT:BUY",
    maxParticipationPct: 10,
    balanceTolPct: 10,
  });
  assertEquals(badLegs.ok ? [] : badLegs.errors, [
    'Other legs: "MSFT:BUY": quantity must be a whole number from 1 to 1000000',
  ]);
});

// ── Balancing ────────────────────────────────────────────────────────────────

test("[programs] the order is the first leg, at its limit; the others follow", () => {
  const legs = programLegs(order(), { pairSymbol: "MSFT", hedgeRatio: 2 });
  assertEquals(
    legs.map((l) => [l.leg, l.asset, l.side, l.quantity, l.limitPrice]),
    [
      ["leg-1", "AAPL", "BUY", 100, 101],
      ["leg-2", "MSFT", "SELL", 200, undefined],
    ]
  );
});

test("[programs] no leg may get more than the tolerance ahead of the slowest", () => {
  const legs = programLegs(order(), { pairSymbol: "MSFT", hedgeRatio: 2 });
  // Nothing filled: each leg may go to 10% of its quantity.
  assertEquals(
    balancedOrders(legs, {}, QUOTES, 0.1).map((o) => [o.leg, o.quantity]),
    [
      ["leg-1", 10],
      ["leg-2", 20],
    ]
  );
  // The first leg is 30% done, the second 5%: only the second may trade, up to 15%.
  const ahead = { "leg-1": fill(30), "leg-2": fill(10) };
  assertEquals(
    balancedOrders(legs, ahead, QUOTES, 0.1).map((o) => [o.leg, o.quantity]),
    [["leg-2", 20]]
  );
});

test("[programs] a leg in flight or without a price sends nothing", () => {
  const legs = programLegs(order(), { pairSymbol: "MSFT", hedgeRatio: 1 });
  assertEquals(
    balancedOrders(legs, { "leg-1": fill(0, true) }, { AAPL: at(100) }, 0.1).map((o) => o.leg),
    []
  );
});

test("[programs] a small tolerance on a small leg still makes progress", () => {
  const legs = programLegs(order({ quantity: 5 }), { pairSymbol: "MSFT", hedgeRatio: 1 });
  assertEquals(
    balancedOrders(legs, {}, QUOTES, 0.01).map((o) => o.quantity),
    [1, 1]
  );
});

test("[programs] done once every leg has filled and nothing is in flight", () => {
  const legs = programLegs(order(), { pairSymbol: "MSFT", hedgeRatio: 1 });
  assert(programDone(legs, { "leg-1": fill(100), "leg-2": fill(100) }));
  assert(!programDone(legs, { "leg-1": fill(100), "leg-2": fill(100, true) }));
  assert(!programDone(legs, { "leg-1": fill(100), "leg-2": fill(60) }));
});

// ── Through the host ─────────────────────────────────────────────────────────

test("[programs] PAIRS sends both legs as children in their own symbols", () => {
  const runtime = startLegRuntime(
    order(),
    { pairSymbol: "MSFT", hedgeRatio: 1, maxImbalancePct: 20 },
    pairs
  );
  assertEquals(pairs.assets(order(), { pairSymbol: "MSFT", hedgeRatio: 1 }), ["AAPL", "MSFT"]);
  const children = sent(legStep(runtime, pairs, progress(), QUOTES, () => 1_000, 1_000));
  assertEquals(
    children.map((c) => [c.childId, c.asset, c.side, c.quantity, c.limitPrice]),
    [
      ["ord-1-pairs-leg-1-1", "AAPL", "BUY", 20, 101],
      ["ord-1-pairs-leg-2-2", "MSFT", "SELL", 20, undefined],
    ]
  );
});

test("[programs] BASKET caps each child at its share of visible depth", () => {
  const basketOrder = order({ strategy: "BASKET" });
  const params = { legs: "MSFT:BUY:200, GOOGL:SELL:50", maxParticipationPct: 5, balanceTolPct: 50 };
  const runtime = startLegRuntime(basketOrder, params, basket);
  const caps: [string, number | undefined][] = [];
  const children = sent(
    legStep(
      runtime,
      basket,
      progress(),
      QUOTES,
      (asset, participation) => {
        caps.push([asset, participation]);
        return 30;
      },
      1_000
    )
  );
  assertEquals(
    children.map((c) => [c.asset, c.side, c.quantity]),
    [
      ["AAPL", "BUY", 30],
      ["MSFT", "BUY", 30],
      ["GOOGL", "SELL", 25],
    ]
  );
  assertEquals(caps, [
    ["AAPL", 0.05],
    ["MSFT", 0.05],
    ["GOOGL", 0.05],
  ]);
});

test("[programs] a program ends complete once all legs fill", () => {
  const runtime: LegRuntime = {
    ...startLegRuntime(order(), { pairSymbol: "MSFT", hedgeRatio: 1 }, pairs),
    childLegs: { a: "leg-1", b: "leg-2" },
    childCount: 2,
  };
  const done = legStep(runtime, pairs, progress({ a: 100, b: 100 }), QUOTES, () => 1_000, 1_000);
  assertEquals(done.kind === "working" && done.runtime.end?.reason, "complete");
});

// ── OMS pre-trade checks ─────────────────────────────────────────────────────

const deps = (
  prices: Record<string, number>,
  refuse: Record<string, string> = {}
): ExtraLegDeps & { checked: LegSpec[] } => {
  const checked: LegSpec[] = [];
  return {
    checked,
    priceFor: (symbol) => Promise.resolve(prices[symbol]),
    riskCheck: (leg) => {
      checked.push(leg);
      return Promise.resolve(refuse[leg.asset] ?? null);
    },
  };
};

const omsOrder = (strategy: string, algoParams: Record<string, unknown>) => ({
  strategy,
  algoParams,
  asset: "AAPL",
  side: "BUY" as const,
  quantity: 100,
});

test("[programs] the OMS prices and risk-checks the other legs", async () => {
  const d = deps({ MSFT: 200, GOOGL: 50 });
  const result = await checkExtraLegs(
    omsOrder("BASKET", { legs: "MSFT:BUY:10, GOOGL:SELL:40" }),
    1_000,
    d
  );
  assertEquals(result.ok && result.notional, 4_000);
  assertEquals(
    d.checked.map((l) => l.asset),
    ["MSFT", "GOOGL"]
  );
  assertEquals(await checkExtraLegs(omsOrder("TWAP", {}), 1_000, d), {
    ok: true,
    notional: 0,
    legs: [],
  });
});

test("[programs] the OMS refuses legs it cannot price, check or allow", async () => {
  const pair = omsOrder("PAIRS", { pairSymbol: "ZZZZ", hedgeRatio: 1 });
  assertEquals(await checkExtraLegs(pair, 1_000, deps({})), {
    ok: false,
    reason: "No reference price available for ZZZZ",
  });
  const same = omsOrder("PAIRS", { pairSymbol: "AAPL", hedgeRatio: 1 });
  assertEquals(await checkExtraLegs(same, 1_000, deps({ AAPL: 100 })), {
    ok: false,
    reason: "Each leg must be in a different symbol",
  });
  const big = omsOrder("PAIRS", { pairSymbol: "MSFT", hedgeRatio: 20 });
  assertEquals(await checkExtraLegs(big, 1_000, deps({ MSFT: 200 })), {
    ok: false,
    reason: "Leg MSFT quantity 2000 exceeds your limit of 1000",
  });
  const refused = omsOrder("PAIRS", { pairSymbol: "MSFT", hedgeRatio: 1 });
  assertEquals(
    await checkExtraLegs(refused, 1_000, deps({ MSFT: 200 }, { MSFT: "position limit" })),
    { ok: false, reason: "Leg MSFT: position limit" }
  );
});
