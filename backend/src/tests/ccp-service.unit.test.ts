import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";

type Handler = (req: Request) => Response | Promise<Response>;
type Listener = (topic: string, raw: unknown) => void;

const captured = vi.hoisted(() => ({
  handler: undefined as undefined | Handler,
  listeners: {} as Record<string, Listener>,
  sent: [] as Array<{ topic: string; payload: Record<string, unknown> }>,
  prices: {} as Record<string, number>,
}));

vi.mock("#veta/bootstrap", () => ({}));
vi.mock("#veta/http", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  serveFetch: (_options: unknown, handler: Handler) => {
    captured.handler = handler;
  },
}));
vi.mock("#veta/market-client", () => ({
  createMarketSimClient: () => ({
    start: () => {},
    getLatest: () => ({ prices: captured.prices }),
  }),
}));
vi.mock("#veta/messaging", () => ({
  createProducer: () =>
    Promise.resolve({
      send: (topic: string, payload: Record<string, unknown>) => {
        captured.sent.push({ topic, payload });
        return Promise.resolve();
      },
    }),
  createConsumer: (group: string) =>
    Promise.resolve({
      onMessage: (fn: Listener) => {
        captured.listeners[group] = fn;
      },
    }),
}));

async function call(path: string, method = "GET") {
  assert(captured.handler);
  return captured.handler(new Request(`http://ccp${path}`, { method }));
}

async function json(path: string) {
  return (await call(path)).json();
}

async function fill(extra: Record<string, unknown> = {}) {
  captured.listeners["ccp-fills"]("orders.filled", {
    execId: "e-1",
    userId: "u-1",
    asset: "AAPL",
    side: "BUY",
    filledQty: 100,
    avgFillPrice: 100,
    counterparty: "XNAS",
    settlementDate: "2099-01-01",
    ...extra,
  });
  await vi.advanceTimersByTimeAsync(0);
}

beforeAll(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-16T12:00:00Z"));
  await import("../ccp/ccp-service.ts");
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(() => {
  captured.sent.length = 0;
});

test("[ccp] serves health and preflight and rejects unknown routes", async () => {
  assertEquals(await json("/health"), { service: "ccp-service", version: "dev", status: "ok" });
  assertEquals((await call("/ccp/stats", "OPTIONS")).status, 204);
  assertEquals((await call("/nope")).status, 404);
});

test("[ccp] unknown users have an empty margin account", async () => {
  const acct = await json("/ccp/margin/ghost");
  assertEquals(acct.userId, "ghost");
  assertEquals(acct.initialMarginPosted, 0);
  assertEquals(acct.positions, {});
});

test("[ccp] ignores incomplete fills and RFQ executions", async () => {
  captured.listeners["ccp-fills"]("orders.filled", { execId: "x" });
  captured.listeners["ccp-fills"]("orders.filled", {
    execId: "x",
    userId: "u",
    asset: "A",
    filledQty: -5,
    avgFillPrice: 1,
  });
  captured.listeners["ccp-rfq"]("rfq.executed", { execId: "x" });
  await vi.advanceTimersByTimeAsync(0);
  assertEquals(captured.sent.length, 0);
  assertEquals((await json("/ccp/stats")).totalNovated, 0);
});

test("[ccp] novates a fill, queues settlement and posts initial margin", async () => {
  await fill();

  assertEquals(
    captured.sent.map((s) => s.topic),
    ["ccp.novation", "ccp.settlement.queued", "ccp.margin"]
  );
  const novation = captured.sent[0].payload;
  assertEquals(novation.ccpCounterparty, "VETA-CCP");
  assertEquals(novation.originalCounterparty, "XNAS");
  assertEquals(novation.notional, 10_000);
  assertEquals(novation.desk, "equity");
  assertEquals(captured.sent[2].payload.marginRequired, 1_000);

  const acct = await json("/ccp/margin/u-1");
  assertEquals(acct.initialMarginPosted, 1_000);
  assertEquals(acct.positions, { AAPL: 100 });
  assertEquals(acct.costBasis, { AAPL: 100 });
});

test("[ccp] defaults a fill with no settlement date to the next equity business day", async () => {
  // Friday 2026-10-16 settles T+1 on Monday, not on the weekend.
  await fill({ execId: "e-2", userId: "u-2", settlementDate: undefined });
  const queued = captured.sent.find((s) => s.topic === "ccp.settlement.queued");
  assertEquals(queued?.payload.settlementDate, "2026-10-19");
});

test("[ccp] novates RFQ executions on the otc market with a T+1 default", async () => {
  captured.listeners["ccp-rfq"]("rfq.executed", {
    execId: "r-1",
    userId: "u-3",
    asset: "UST10Y",
    side: "SELL",
    quantity: 10,
    price: 99,
    notional: 990,
    dealerId: "GSCO",
  });
  await vi.advanceTimersByTimeAsync(0);

  const novation = captured.sent.find((s) => s.topic === "ccp.novation");
  assertEquals(novation?.payload.marketType, "otc");
  assertEquals(novation?.payload.desk, "fi");
  assertEquals(novation?.payload.originalCounterparty, "GSCO");
  assertEquals(novation?.payload.settlementDate, "2026-10-19");
  assertEquals(captured.sent.find((s) => s.topic === "ccp.margin")?.payload.marginRequired, 19.8);
});

test("[ccp] lists pending settlements, filtered by user and by date", async () => {
  const all = await json("/ccp/settlements");
  assertEquals(all.total, 3);
  assertEquals(
    all.obligations.map((o: { settlementDate: string }) => o.settlementDate),
    ["2026-10-19", "2026-10-19", "2099-01-01"]
  );
  assertEquals((await json("/ccp/settlements?userId=u-2")).total, 1);

  const byDate = await json("/ccp/settlements/2099-01-01");
  assertEquals(byDate.date, "2099-01-01");
  assertEquals(byDate.total, 1);
  assertEquals((await json("/ccp/settlements/2099-01-01?userId=other")).total, 0);

  const stats = await json("/ccp/stats");
  assertEquals(stats.totalNovated, 3);
  assertEquals(stats.pendingObligations, 3);
  assertEquals(stats.pendingByDate["2099-01-01"], 1);
  assertEquals(stats.marginAccountCount, 3);
});

test("[ccp] mark to market calls variation margin when losses breach maintenance", async () => {
  captured.prices = { AAPL: 85 };
  await vi.advanceTimersByTimeAsync(10_000);

  const call = captured.sent.find(
    (s) => s.topic === "ccp.margin" && s.payload.type === "variation"
  );
  assertEquals(call?.payload.userId, "u-1");
  assertEquals(call?.payload.unrealisedPnl, -1_500);
  assertEquals(call?.payload.variationCall, 1_500);
  assertEquals((await json("/ccp/margin/u-1")).unrealisedPnl, -1_500);
});

test("[ccp] mark to market stays quiet when prices hold", async () => {
  captured.sent.length = 0;
  captured.prices = { AAPL: 100 };
  await vi.advanceTimersByTimeAsync(10_000);
  assertEquals(
    captured.sent.filter((s) => s.payload.userId === "u-1" && s.payload.type === "variation")
      .length,
    0
  );
});

test("[ccp] the settlement sweep settles due obligations and releases margin", async () => {
  vi.setSystemTime(new Date("2026-10-17T12:00:00Z"));
  captured.sent.length = 0;
  await vi.advanceTimersByTimeAsync(30_000);
  assertEquals(captured.sent.filter((s) => s.topic === "ccp.settlement.complete").length, 0);

  vi.setSystemTime(new Date("2026-10-19T12:00:00Z"));
  await vi.advanceTimersByTimeAsync(30_000);
  const completed = captured.sent.filter((s) => s.topic === "ccp.settlement.complete");
  assertEquals(completed.map((c) => c.payload.userId).sort(), ["u-2", "u-3"]);

  const acct = await json("/ccp/margin/u-3");
  assertEquals(acct.initialMarginPosted, 0);
  assertEquals(acct.positions, {});

  const stats = await json("/ccp/stats");
  assertEquals(stats.totalSettled, 2);
  assertEquals(stats.pendingObligations, 1);
});

test("[ccp] a partially settled position keeps its remaining quantity", async () => {
  vi.setSystemTime(new Date("2026-10-19T12:00:00Z"));
  captured.sent.length = 0;
  await fill({ execId: "e-9", userId: "u-9", filledQty: 10, settlementDate: "2026-10-19" });
  await fill({ execId: "e-10", userId: "u-9", filledQty: 5, settlementDate: "2099-01-01" });
  assertEquals((await json("/ccp/margin/u-9")).positions, { AAPL: 15 });

  await vi.advanceTimersByTimeAsync(30_000);
  assertEquals((await json("/ccp/margin/u-9")).positions, { AAPL: 5 });
});

const swapSubmission = (extra: Record<string, unknown> = {}) => ({
  tradeId: "RT1",
  userId: "u-r",
  counterparty: "Harbourline Pensions",
  description: "SOFR 5Y pay 4.000%",
  currency: "USD",
  swap: {
    notional: 10_000_000,
    tenorYears: 5,
    startYears: 0,
    fixedRate: 0.04,
    direction: "pay-fixed",
  },
  dv01: -4_500,
  pv: 1_200,
  ts: Date.now(),
  ...extra,
});

async function onRates(topic: string, raw: unknown) {
  captured.listeners["ccp-rates"](topic, raw);
  await vi.advanceTimersByTimeAsync(0);
}

const results = () =>
  captured.sent.filter((s) => s.topic === "rates.clearing.result").map((s) => s.payload);

test("[ccp] rejects a swap submission it cannot clear", async () => {
  await onRates("rates.clearing.submit", swapSubmission({ tradeId: "RT0", dv01: undefined }));
  assertEquals(
    results().map((r) => [r.tradeId, r.status, r.reason]),
    [["RT0", "rejected", "dv01 is required"]]
  );
  assertEquals((await json("/ccp/swaps")).total, 0);
});

test("[ccp] clears a swap facing VETA-CCP with initial margin from its DV01", async () => {
  await onRates("rates.clearing.submit", swapSubmission());
  assertEquals(
    captured.sent.map((s) => s.topic),
    ["ccp.novation", "ccp.margin", "rates.clearing.result"]
  );
  const novation = captured.sent[0].payload;
  assertEquals(novation.marketType, "otc-swap");
  assertEquals(novation.originalCounterparty, "Harbourline Pensions");
  assertEquals(captured.sent[1].payload.marginRequired, 225_000, "|dv01| x 50bp stress");
  const [result] = results();
  assertEquals(result.status, "cleared");
  assertEquals(result.initialMargin, 225_000);
  assert(String(result.ccpTradeId).startsWith("CCP-S"));
  assertEquals((await json("/ccp/margin/u-r")).initialMarginPosted, 225_000);
});

test("[ccp] a resubmitted swap gets the same answer without more margin", async () => {
  await onRates("rates.clearing.submit", swapSubmission());
  assertEquals(
    captured.sent.map((s) => s.topic),
    ["rates.clearing.result"]
  );
  assertEquals((await json("/ccp/margin/u-r")).initialMarginPosted, 225_000);
  const swaps = await json("/ccp/swaps?userId=u-r");
  assertEquals(swaps.total, 1);
  assertEquals(swaps.swaps[0].ccpTradeId, results()[0].ccpTradeId);
  assertEquals((await json("/ccp/swaps?userId=nobody")).total, 0);
  assertEquals((await json("/ccp/stats")).clearedSwaps, 1);
});

test("[ccp] terminating a cleared swap releases its margin, once", async () => {
  await onRates("rates.clearing.terminate", { tradeId: "RT1" });
  const release = captured.sent.find((s) => s.topic === "ccp.margin");
  assertEquals(release?.payload.type, "release");
  assertEquals(release?.payload.marginReleased, 225_000);
  assertEquals(
    results().map((r) => [r.status, r.reason]),
    [["terminated", "matured"]]
  );
  assertEquals((await json("/ccp/margin/u-r")).initialMarginPosted, 0);
  assertEquals((await json("/ccp/stats")).clearedSwaps, 0);
  assert((await json("/ccp/swaps")).swaps[0].terminatedAt);

  captured.sent.length = 0;
  await onRates("rates.clearing.terminate", { tradeId: "RT1" });
  await onRates("rates.clearing.terminate", { tradeId: "unknown" });
  assertEquals(captured.sent.length, 0);
});
