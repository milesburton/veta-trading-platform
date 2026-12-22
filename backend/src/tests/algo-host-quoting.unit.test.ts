import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { NO_SIDE_FILLS, type OrderProgress } from "../algo/fill-progress.ts";
import { EMPTY_MARKET, type MarketContext, type WorkingOrder } from "../algo/host/plugin.ts";
import { marketMakerPlugin, quotePrices } from "../algo/host/plugins/market-maker.ts";
import {
  inventoryOf,
  pnlOf,
  QUOTE_SETTLE_GRACE_MS,
  type QuoteRuntime,
  type QuoteStepResult,
  type QuotingPlugin,
  quoteStep,
  roomFor,
  startQuoteRuntime,
} from "../algo/host/quoting.ts";

const plugin = marketMakerPlugin as QuotingPlugin<unknown>;
const quote = { bid: 99.99, ask: 100.01, mid: 100 };
const continuous: MarketContext = { ...EMPTY_MARKET, phase: "CONTINUOUS" };
const params = { spreadBps: 10, quoteSize: 100, skewFactor: 0.5, lossLimit: 1_000, quoteSecs: 5 };

const order: WorkingOrder = {
  orderId: "mm-1",
  strategy: "MARKET_MAKER",
  asset: "AAPL",
  side: "BUY",
  quantity: 500,
  receivedAt: 0,
  expiresAt: 600_000,
};

const progress = (
  buy = { qty: 0, notional: 0 },
  sell = { qty: 0, notional: 0 },
  doneChildIds: string[] = []
): OrderProgress => ({
  orderId: "mm-1",
  filledQty: buy.qty + sell.qty,
  avgFillPrice: 0,
  filledChildIds: [],
  doneChildIds,
  sides: { ...NO_SIDE_FILLS, buy, sell },
  children: {},
});

const run = (
  runtime: QuoteRuntime,
  now: number,
  p: OrderProgress | null = progress(),
  market = continuous
): QuoteStepResult => quoteStep(runtime, plugin, p, quote, now, market);

const working = (result: QuoteStepResult) => {
  if (result.kind !== "working") throw new Error(`expected working, got ${result.kind}`);
  return result;
};

test("quotes straddle the mid by the spread and move against inventory", () => {
  const flat = quotePrices(100, 10, 0.5, 0);
  assertEquals(
    [flat.bid, flat.ask].map((p) => Number(p.toFixed(4))),
    [99.95, 100.05]
  );
  const long = quotePrices(100, 10, 1, 1);
  // Fully long at skew 1: both quotes down by half the spread, the ask now at the mid.
  assertEquals(
    [long.bid, long.ask].map((p) => Number(p.toFixed(4))),
    [99.9, 100]
  );
  const short = quotePrices(100, 10, 1, -2);
  assertEquals(
    [short.bid, short.ask].map((p) => Number(p.toFixed(4))),
    [100, 100.1]
  );
});

test("inventory, P&L and room on each side", () => {
  const p = progress({ qty: 300, notional: 29_970 }, { qty: 100, notional: 10_010 });
  assertEquals(inventoryOf(p), 200);
  // Cash -19,960 plus 200 shares at 100.
  assertEquals(pnlOf(p, 100), 40);
  assertEquals(roomFor("BUY", 200, 500), 300);
  assertEquals(roomFor("SELL", 200, 500), 700);
  assertEquals(roomFor("BUY", 600, 500), 0);
});

test("the first evaluation quotes both sides with their own expiry", () => {
  const first = working(run(startQuoteRuntime(order, params, plugin), 1_000));
  assertEquals(
    first.children.map((c) => [c.childId, c.side, c.quantity, c.limitPrice, c.expiresAt]),
    [
      ["mm-1-market_maker-1", "BUY", 100, 99.95, 6_000],
      ["mm-1-market_maker-2", "SELL", 100, 100.05, 6_000],
    ]
  );
  // Both sides working: nothing new until one of them is done.
  assertEquals(working(run(first.runtime, 3_000)).children, []);
});

test("a side that is done is quoted again; one still resting is left alone", () => {
  const first = working(run(startQuoteRuntime(order, params, plugin), 1_000));
  const filledBid = progress({ qty: 100, notional: 9_995 }, undefined, ["mm-1-market_maker-1"]);
  const next = working(run(first.runtime, 3_000, filledBid));
  assertEquals(
    next.children.map((c) => [c.childId, c.side]),
    [["mm-1-market_maker-3", "BUY"]]
  );
  assertEquals(next.runtime.ask?.childId, "mm-1-market_maker-2");
});

test("a quote with no done record counts as done once well past its expiry", () => {
  const first = working(run(startQuoteRuntime(order, params, plugin), 1_000));
  assertEquals(working(run(first.runtime, 6_000 + QUOTE_SETTLE_GRACE_MS - 1)).children, []);
  assertEquals(working(run(first.runtime, 6_000 + QUOTE_SETTLE_GRACE_MS)).children.length, 2);
});

test("at the inventory limit only the side that reduces it is quoted", () => {
  const long = progress({ qty: 500, notional: 50_000 });
  const result = working(run(startQuoteRuntime(order, params, plugin), 1_000, long));
  assertEquals(
    result.children.map((c) => c.side),
    ["SELL"]
  );
  // Close to the limit, the bid is cut to what is left.
  const nearly = progress({ qty: 450, notional: 45_000 });
  const capped = working(run(startQuoteRuntime(order, params, plugin), 1_000, nearly));
  assertEquals(
    capped.children.map((c) => [c.side, c.quantity]),
    [
      ["BUY", 50],
      ["SELL", 100],
    ]
  );
});

test("the loss limit stops quoting, and the order ends once its quotes are done", () => {
  const first = working(run(startQuoteRuntime(order, params, plugin), 1_000));
  // Bought 500 at 102 with the mid at 100: down 1,000.
  const losing = progress({ qty: 500, notional: 51_000 });
  const stopping = working(run(first.runtime, 3_000, losing));
  assertEquals(stopping.children, []);
  assert(stopping.runtime.stopped?.startsWith("loss limit"));
  const done = progress({ qty: 500, notional: 51_000 }, undefined, [
    "mm-1-market_maker-1",
    "mm-1-market_maker-2",
  ]);
  const ended = run(stopping.runtime, 4_000, done);
  assert(ended.kind === "stopped" && ended.reason.startsWith("loss limit"));
});

test("no quotes outside continuous trading, without the journal, or past expiry", () => {
  const rt = startQuoteRuntime(order, params, plugin);
  const auction = { ...EMPTY_MARKET, phase: "CLOSING_AUCTION" as const };
  assertEquals(working(run(rt, 1_000, progress(), auction)).children, []);
  assertEquals(working(run(rt, 1_000, null)).children, []);
  assertEquals(run(rt, 600_000).kind, "expired");
});

test("quotes never outlive the parent", () => {
  const late = working(run(startQuoteRuntime(order, params, plugin), 598_000));
  assert(late.children.every((c) => c.expiresAt === 600_000));
});

test("a crossed decision sends nothing", () => {
  const crossing: QuotingPlugin<unknown> = {
    ...plugin,
    quote: ({ state }) => ({
      bid: { price: 100.1, quantity: 10 },
      ask: { price: 100, quantity: 10 },
      state,
    }),
  };
  const result = quoteStep(
    startQuoteRuntime(order, params, crossing),
    crossing,
    progress(),
    quote,
    1_000,
    continuous
  );
  assertEquals(working(result).children, []);
});
