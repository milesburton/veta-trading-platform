import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { RatesTrade } from "../rfq/rates-book.ts";
import { PricingError } from "../rfq/rates-pricer.ts";
import type { RatesProduct } from "../rfq/rates-products.ts";
import { handleRatesRoute, type RatesRouteContext } from "../rfq/rates-routes.ts";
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

function harness(): RatesRouteContext & { booked: RatesTrade[] } {
  let seq = 0;
  const booked: RatesTrade[] = [];
  return {
    store: createInMemoryRfqStore<RatesTrade>(),
    pricer: inProcessPricer,
    nextId: () => `RT${++seq}`,
    now: () => 1_000,
    onBooked: async (trades) => {
      booked.push(...trades);
    },
    booked,
  };
}

async function call(ctx: RatesRouteContext, method: string, path: string, body?: unknown) {
  const url = new URL(`http://rfq${path}`);
  const req = new Request(url, {
    method,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const res = await handleRatesRoute(req, url, ctx);
  return { status: res?.status, body: res ? await res.json() : null };
}

test("catalogue lists indices with conventions and the books", async () => {
  const { status, body } = await call(harness(), "GET", "/rates/catalogue");
  assertEquals(status, 200);
  assertEquals(
    body.indices.map((i: { index: string; currency: string }) => `${i.currency} ${i.index}`),
    ["USD SOFR", "GBP SONIA", "EUR ESTR"]
  );
  assertEquals(body.books, ["RATES-SWAPS", "RATES-VOL", "RATES-HEDGE"]);
});

test("price previews the mark, signed for our side, and the hedge", async () => {
  const ctx = harness();
  const buy = await call(ctx, "POST", "/rates/price", { product: PAYER, side: "buy" });
  const sell = await call(ctx, "POST", "/rates/price", { product: PAYER, side: "sell" });
  assertEquals(buy.status, 200);
  assert(buy.body.mark.pv > 0 && sell.body.mark.pv < 0);
  assertEquals(buy.body.hedge.product.swap.direction, "receive-fixed");
  assertEquals(sell.body.hedge.product.swap.direction, "pay-fixed");
  assertEquals((await ctx.store.values()).length, 0);
});

test("bad bodies are rejected with the reason", async () => {
  const ctx = harness();
  assertEquals((await call(ctx, "POST", "/rates/trades", "{")).body.error, "Invalid JSON body");
  assertEquals((await call(ctx, "POST", "/rates/trades", "1")).body.error, "Invalid JSON body");
  const bad = await call(ctx, "POST", "/rates/price", { product: { ...PAYER, index: "LIBOR" } });
  assertEquals([bad.status, bad.body.error], [400, "index must be one of SOFR, SONIA, ESTR"]);
  const terms = await call(ctx, "POST", "/rates/trades", {
    product: { ...PAYER, option: { ...PAYER.option, strike: 0 } },
  });
  assertEquals([terms.status, terms.body.error], [400, "strike must be a positive number"]);
  assertEquals((await ctx.store.values()).length, 0);
});

test("book, list, filter, fetch, position and cancel", async () => {
  const ctx = harness();
  const booked = await call(ctx, "POST", "/rates/trades", {
    product: PAYER,
    side: "buy",
    deltaHedge: true,
    traderId: "u-7",
  });
  assertEquals(booked.status, 201);
  assertEquals(booked.body.trades.length, 2);
  assertEquals(ctx.booked.length, 2);

  const all = await call(ctx, "GET", "/rates/trades");
  assertEquals(all.body.total, 2);
  const hedges = await call(ctx, "GET", "/rates/trades?book=RATES-HEDGE");
  assertEquals(
    hedges.body.trades.map((t: RatesTrade) => t.tradeId),
    ["RT2"]
  );

  assertEquals((await call(ctx, "GET", "/rates/trades/RT1")).body.traderId, "u-7");
  assertEquals((await call(ctx, "GET", "/rates/trades/RT9")).status, 404);

  const positions = await call(ctx, "GET", "/rates/positions");
  assertEquals(positions.body.rows.length, 2);
  const volOnly = await call(ctx, "GET", "/rates/positions?book=RATES-VOL");
  assertEquals(volOnly.body.rows.length, 1);

  assertEquals((await call(ctx, "PUT", "/rates/trades/RT2/cancel")).body.state, "CANCELLED");
  assertEquals((await call(ctx, "PUT", "/rates/trades/RT2/cancel")).status, 409);
  assertEquals((await call(ctx, "PUT", "/rates/trades/RT9/cancel")).status, 404);
  assertEquals((await call(ctx, "GET", "/rates/positions")).body.rows.length, 1);
});

test("other paths are not handled", async () => {
  assertEquals((await call(harness(), "DELETE", "/rates/trades")).status, undefined);
});

test("analytics outages become 502s; other errors are not swallowed", async () => {
  const down = harness();
  down.pricer = {
    ...inProcessPricer,
    option: () => Promise.reject(new PricingError("analytics unreachable", 503)),
  };
  const res = await call(down, "POST", "/rates/price", { product: PAYER });
  assertEquals([res.status, res.body.error], [502, "analytics unreachable"]);
  const broken = harness();
  broken.pricer = { ...inProcessPricer, option: () => Promise.reject(new Error("boom")) };
  const err = await call(broken, "POST", "/rates/price", { product: PAYER }).catch((e: Error) => e);
  assertEquals((err as Error).message, "boom");
});
