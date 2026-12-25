import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { RatesTrade } from "../rfq/rates-book.ts";
import type { RatesProduct } from "../rfq/rates-products.ts";
import { createRfqDesk, type RatesRfqContext, referenceFor } from "../rfq/rates-rfq-desk.ts";
import type { RatesRfq } from "../rfq/rates-rfq.ts";
import { createInMemoryRfqStore } from "../rfq/rfq-store.ts";
import { inProcessPricer } from "./rates-test-pricer.ts";

const PAYER: RatesProduct = {
  type: "option",
  index: "SOFR",
  option: {
    instrument: "swaption",
    side: "payer",
    expiryYears: 1,
    tenorYears: 5,
    strike: 0.04,
    vol: 0.2,
    notional: 100_000_000,
  },
};

const SWAP: RatesProduct = {
  type: "irs",
  index: "SONIA",
  swap: {
    startYears: 0,
    tenorYears: 10,
    fixedRate: 0.04,
    direction: "pay-fixed",
    notional: 50_000_000,
  },
};

function harness() {
  let clock = 0;
  let rfqSeq = 0;
  let tradeSeq = 0;
  const ctx: RatesRfqContext = {
    store: createInMemoryRfqStore<RatesRfq>(),
    trades: createInMemoryRfqStore<RatesTrade>(),
    pricer: inProcessPricer,
    nextRfqId: () => `RR${++rfqSeq}`,
    nextTradeId: () => `RT${++tradeSeq}`,
    now: () => clock,
    rng: () => 0.5,
  };
  const desk = createRfqDesk(ctx);
  const advance = async (ms: number) => {
    clock += ms;
    await desk.tick();
  };
  async function call(method: string, path: string, body?: unknown) {
    const url = new URL(`http://rfq${path}`);
    const req = new Request(url, {
      method,
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const res = await desk.handle(req, url);
    return { status: res?.status, body: res ? await res.json() : null };
  }
  return { ctx, desk, advance, call };
}

const ALICE = { actorId: "alice", actorRole: "trader" };
const CLIENT = { actorId: "client-1", actorRole: "external-client" };
const DANA = { actorId: "dana", actorRole: "trader" };
const qs = (a: { actorId: string; actorRole: string }) =>
  `actorId=${a.actorId}&actorRole=${a.actorRole}`;

test("reference mids: premium in bp, vols in vol units, swaps at par in percent", async () => {
  const premium = await referenceFor(inProcessPricer, PAYER, "premium");
  assertEquals(premium.unit, "bp");
  assert(premium.mid > 100 && premium.width >= 0.5);
  const black = await referenceFor(inProcessPricer, PAYER, "black-vol");
  assertEquals([black.mid, black.width, black.unit], [20, 0.5, "% vol"]);
  const swap = await referenceFor(inProcessPricer, SWAP, "rate");
  assertEquals(swap.unit, "%");
  assert(swap.mid > 1 && swap.mid < 10);
  const big = { ...SWAP, swap: { ...SWAP.swap, notional: 500_000_000 } };
  assertEquals((await referenceFor(inProcessPricer, big, "rate")).width, 0.004 * 2);
});

test("lists the dealer panel", async () => {
  const { call } = harness();
  const { body } = await call("GET", "/rates/rfq/dealers");
  assertEquals(body.dealers.length, 6);
  assertEquals(body.dealers.at(-1).id, "VETA");
});

test("bad requests are rejected with the reason", async () => {
  const { call } = harness();
  const ask = (over: Record<string, unknown>) =>
    call("POST", "/rates/rfq", {
      product: PAYER,
      basis: "premium",
      panel: ["NBM"],
      ...ALICE,
      ...over,
    });
  assertEquals((await call("POST", "/rates/rfq", "{")).body.error, "Invalid JSON body");
  assertEquals(
    (await ask({ basis: "rate" })).body.error,
    "basis must be one of premium, black-vol, normal-vol"
  );
  assertEquals(
    (await ask({ side: "short" })).body.error,
    "side must be buy or sell, or left out for a two-way"
  );
  assertEquals(
    (await ask({ panel: ["VETA"] })).body.error,
    "the VETA desk cannot quote its own RFQ"
  );
  assertEquals((await ask({ ttlSeconds: 5 })).body.error, "ttlSeconds must be 15 to 120");
  assertEquals((await ask({ product: { ...PAYER, index: "LIBOR" } })).status, 400);
  assertEquals((await call("POST", "/rates/rfq/RR9/explode", ALICE)).status, undefined);
  assertEquals((await call("POST", "/rates/rfq/RR9/execute", ALICE)).status, 404);
});

test("an internal RFQ quotes, lifts and books the trade and hedge against the dealer", async () => {
  const { ctx, advance, call } = harness();
  const sent = await call("POST", "/rates/rfq", {
    product: PAYER,
    basis: "premium",
    panel: ["NBM", "CWY"],
    deltaHedge: true,
    ...ALICE,
  });
  assertEquals([sent.status, sent.body.state, sent.body.rfqId], [201, "QUOTING", "RR1"]);
  assertEquals(
    sent.body.description,
    "USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m"
  );
  await advance(6_000);
  const live = await call("GET", `/rates/rfq/RR1?${qs(ALICE)}`);
  assert(live.body.quotes.every((q: { status: string }) => q.status === "QUOTED"));
  const offer = live.body.quotes[0].offer;

  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "NBM",
    side: "buy",
    ...ALICE,
  });
  assertEquals([done.status, done.body.state, done.body.fill.level], [200, "EXECUTED", offer]);
  assertEquals(done.body.fill.tradeIds, ["RT1", "RT2"]);
  const [trade, hedge] = await Promise.all(["RT1", "RT2"].map((id) => ctx.trades.get(id)));
  assertEquals(
    [trade?.side, trade?.counterparty, trade?.traderId],
    ["buy", "Northbridge Markets", "alice"]
  );
  assertEquals([trade?.rfqId, trade?.tradedLevel], ["RR1", `${offer} bp`]);
  assertEquals(trade?.bookedPv, (offer / 10_000) * 100_000_000);
  assertEquals(hedge?.product.type, "irs");

  const again = await call("POST", "/rates/rfq/RR1/pass", ALICE);
  assertEquals([again.status, again.body.error], [409, "RFQ is EXECUTED"]);
});

test("a swap RFQ deals at the traded rate", async () => {
  const { ctx, advance, call } = harness();
  const sent = await call("POST", "/rates/rfq", {
    product: SWAP,
    basis: "rate",
    side: "sell",
    panel: ["CWY"],
    ...ALICE,
  });
  assertEquals(sent.body.description, "GBP SONIA 10y OIS, 50m");
  await advance(6_000);
  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "CWY",
    side: "sell",
    ...ALICE,
  });
  const trade = await ctx.trades.get("RT1");
  const swap = trade?.product.type === "irs" ? trade.product.swap : undefined;
  assertEquals([swap?.direction, swap?.fixedRate], ["receive-fixed", done.body.fill.level / 100]);
  assertEquals(trade?.bookedPv, 0);
});

test("a client RFQ: the desk quotes, wins and books the other side; others see nothing", async () => {
  const { ctx, advance, call } = harness();
  await call("POST", "/rates/rfq", {
    product: PAYER,
    basis: "black-vol",
    panel: ["VETA", "NBM"],
    ...CLIENT,
  });
  await advance(6_000);
  const other = await call("GET", "/rates/rfq?actorId=client-2&actorRole=external-client");
  assertEquals(other.body.rfqs, []);
  const blotter = await call("GET", `/rates/rfq?${qs(DANA)}`);
  assertEquals(blotter.body.rfqs[0].quotes.length, 1);

  const quote = await call("POST", "/rates/rfq/RR1/desk-quote", {
    bid: 19.6,
    offer: 20.4,
    hedge: false,
    ...DANA,
  });
  assertEquals(quote.body.quotes[0].status, "QUOTED");
  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "VETA",
    side: "buy",
    ...CLIENT,
  });
  assertEquals(done.body.fill.level, 20.4);
  assertEquals(done.body.fill.tradeIds, ["RT1"]);
  const trade = await ctx.trades.get("RT1");
  assertEquals(
    [trade?.side, trade?.counterparty, trade?.traderId],
    ["sell", "Client client-1", "dana"]
  );
  assert(Number(trade?.bookedPv) < 0);
});

test("a client trade done away books nothing for the desk", async () => {
  const { ctx, advance, call } = harness();
  await call("POST", "/rates/rfq", {
    product: PAYER,
    basis: "premium",
    panel: ["VETA", "NBM"],
    ...CLIENT,
  });
  await advance(6_000);
  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "NBM",
    side: "sell",
    ...CLIENT,
  });
  assertEquals(done.body.fill.tradeIds, []);
  assertEquals((await ctx.trades.values()).length, 0);
  const deskView = await call("GET", `/rates/rfq/RR1?${qs(DANA)}`);
  assertEquals([deskView.body.fill, deskView.body.quotes[0].status], [undefined, "DONE_AWAY"]);
});

test("RFQs expire on the ticker and reload from the store", async () => {
  const { ctx, advance, call } = harness();
  await call("POST", "/rates/rfq", {
    product: PAYER,
    basis: "premium",
    panel: ["NBM"],
    ttlSeconds: 15,
    ...ALICE,
  });
  await advance(15_000);
  assertEquals((await ctx.store.get("RR1"))?.state, "EXPIRED");

  const fresh = createRfqDesk({ ...ctx, now: () => 0 });
  await ctx.store.set("RR2", {
    ...((await ctx.store.get("RR1")) as RatesRfq),
    rfqId: "RR2",
    state: "QUOTING",
  });
  await fresh.load();
  assertEquals((await ctx.store.get("RR2"))?.state, "QUOTING");
});

test("a failed booking is recorded on the RFQ", async () => {
  const { ctx, advance, call } = harness();
  await call("POST", "/rates/rfq", { product: PAYER, basis: "premium", panel: ["NBM"], ...ALICE });
  await advance(6_000);
  ctx.trades.set = async () => {
    throw new Error("db down");
  };
  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "NBM",
    side: "buy",
    ...ALICE,
  });
  assertEquals(done.body.state, "EXECUTED");
  assertEquals(done.body.events.at(-1).detail, "booking failed: db down");
});

test("a normal-vol RFQ converts the Black vol at the same price and deals in bp vol", async () => {
  const { ctx, advance, call } = harness();
  const sent = await call("POST", "/rates/rfq", {
    product: PAYER,
    basis: "normal-vol",
    panel: ["NBM"],
    ...ALICE,
  });
  assertEquals(
    [sent.status, sent.body.unit, sent.body.product.option.volType],
    [201, "bp vol", "normal"]
  );
  assert(sent.body.mid > 60 && sent.body.mid < 120, `normal vol ${sent.body.mid}bp`);
  await advance(6_000);
  const done = await call("POST", "/rates/rfq/RR1/execute", {
    dealerId: "NBM",
    side: "buy",
    ...ALICE,
  });
  const trade = await ctx.trades.get("RT1");
  const option = trade?.product.type === "option" ? trade.product.option : undefined;
  assertEquals(option?.vol, done.body.fill.level / 10_000);
  assert(Number(trade?.bookedPv) > 0);
});

test("caps quote on premium or Black vol, not normal vol", async () => {
  const { call } = harness();
  const cap: RatesProduct = {
    type: "option",
    index: "SOFR",
    option: { instrument: "cap", tenorYears: 5, strike: 0.045, vol: 0.25, notional: 100_000_000 },
  };
  const res = await call("POST", "/rates/rfq", {
    product: cap,
    basis: "normal-vol",
    panel: ["NBM"],
    ...ALICE,
  });
  assertEquals([res.status, res.body.error], [400, "basis must be one of premium, black-vol"]);
});

test("Bermudans quote on premium only, and price off the tree", async () => {
  const { call } = harness();
  const bermudan: RatesProduct = {
    type: "option",
    index: "SOFR",
    option: {
      instrument: "swaption",
      side: "payer",
      expiryYears: 2,
      tenorYears: 8,
      strike: 0.04,
      vol: 0.2,
      notional: 100_000_000,
      exercise: "bermudan",
    },
  };
  const ask = (basis: string) =>
    call("POST", "/rates/rfq", { product: bermudan, basis, panel: ["NBM"], ...ALICE });
  const vol = await ask("black-vol");
  assertEquals([vol.status, vol.body.error], [400, "basis must be one of premium"]);
  const premium = await ask("premium");
  assertEquals(premium.status, 201);
  assert(premium.body.description.includes("10nc2 payer Bermudan (annual)"));
  assert(premium.body.mid > 0);
});
