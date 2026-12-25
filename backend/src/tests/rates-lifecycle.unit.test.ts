import { test } from "#veta/test";
import { assert, assertEquals, assertExists } from "#veta/test-assert";
import { buildTrades, type RatesTrade } from "../rfq/rates-book.ts";
import {
  CLEARING_RETRY_MS,
  endAt,
  type LifecycleContext,
  runLifecycle,
  underlyingSwap,
} from "../rfq/rates-lifecycle.ts";
import { applyClearingResult } from "../rfq/rates-post-trade.ts";
import type { RatesProduct } from "../rfq/rates-products.ts";
import { createInMemoryRfqStore } from "../rfq/rfq-store.ts";
import { inProcessPricer } from "./rates-test-pricer.ts";

const YEAR_MS = 365 * 24 * 3_600_000;
const BOOKED = Date.parse("2026-12-25T15:00:00Z");
const AFTER_EXPIRY = BOOKED + YEAR_MS + 1;

const swaption = (
  side: "payer" | "receiver",
  strike: number,
  settlement?: "cash"
): RatesProduct => ({
  type: "option",
  index: "SOFR",
  ...(settlement ? { settlement } : {}),
  option: {
    instrument: "swaption",
    side,
    expiryYears: 1,
    tenorYears: 5,
    strike,
    vol: 0.2,
    notional: 100_000_000,
  },
});

const SHORT_SWAP: RatesProduct = {
  type: "irs",
  index: "SOFR",
  swap: {
    startYears: 0,
    tenorYears: 0.25,
    fixedRate: 0.04,
    direction: "pay-fixed",
    notional: 10_000_000,
  },
};

function harness() {
  let seq = 0;
  const calls = {
    booked: [] as RatesTrade[],
    resubmitted: [] as string[],
    matured: [] as string[],
  };
  const ctx: LifecycleContext = {
    store: createInMemoryRfqStore<RatesTrade>(),
    pricer: inProcessPricer,
    nextId: () => `RT${++seq}`,
    onBooked: async (trades) => {
      calls.booked.push(...trades);
    },
    resubmit: async (t) => {
      calls.resubmitted.push(t.tradeId);
    },
    onMatured: async (t) => {
      calls.matured.push(t.tradeId);
    },
  };
  const book = async (product: RatesProduct, side: "buy" | "sell" = "buy", at = BOOKED) => {
    const [trade] = await buildTrades(
      inProcessPricer,
      { product, side, counterparty: "Harbourline Pensions", traderId: "u-7" },
      ctx.nextId,
      at
    );
    await ctx.store.set(trade.tradeId, trade);
    return trade;
  };
  const get = async (id: string) => {
    const t = await ctx.store.get(id);
    assert(t, `no trade ${id}`);
    return t;
  };
  return { ctx, calls, book, get };
}

test("[rates-lifecycle] terms end at expiry for swaptions and at maturity for swaps and caps", async () => {
  const h = harness();
  assertEquals(endAt(await h.book(swaption("payer", 0.04))), BOOKED + YEAR_MS);
  assertEquals(endAt(await h.book(SHORT_SWAP)), BOOKED + 0.25 * YEAR_MS);
  const cap: RatesProduct = {
    type: "option",
    index: "ESTR",
    option: { instrument: "cap", tenorYears: 3, strike: 0.03, vol: 0.25 },
  };
  assertEquals(endAt(await h.book(cap)), BOOKED + 3 * YEAR_MS);
});

test("[rates-lifecycle] the underlying swap follows who holds the option", async () => {
  const h = harness();
  const dir = async (side: "payer" | "receiver", trade: "buy" | "sell") =>
    underlyingSwap(
      (await h.book(swaption(side, 0.04), trade)) as Parameters<typeof underlyingSwap>[0]
    ).direction;
  assertEquals(await dir("payer", "buy"), "pay-fixed");
  assertEquals(await dir("payer", "sell"), "receive-fixed");
  assertEquals(await dir("receiver", "buy"), "receive-fixed");
  assertEquals(await dir("receiver", "sell"), "pay-fixed");
});

test("[rates-lifecycle] nothing happens before a trade's term ends", async () => {
  const h = harness();
  const t = await h.book(swaption("payer", 0.005));
  const summary = await runLifecycle(h.ctx, BOOKED + YEAR_MS / 2);
  assertEquals(summary.exercised, []);
  assertEquals((await h.get(t.tradeId)).state, "LIVE");
});

const details = (t: RatesTrade): string[] => (t.events ?? []).map((e) => e.detail);
const statusOf = (x?: { status: string }): string | undefined => x?.status;

test("[rates-lifecycle] an in-the-money physical swaption is exercised into a swap sent for clearing", async () => {
  const h = harness();
  const option = await h.book(swaption("payer", 0.005));
  const summary = await runLifecycle(h.ctx, AFTER_EXPIRY);
  assertEquals([summary.exercised, summary.booked], [["RT1"], ["RT2"]]);

  const exercised = await h.get(option.tradeId);
  assertEquals(exercised.state, "EXERCISED");
  const ex = exercised.exercise;
  assertExists(ex);
  assertEquals([ex.decision, ex.underlyingTradeId], ["exercised", "RT2"]);
  assert(ex.intrinsic > 0, "we hold an in-the-money payer");
  assert(details(exercised).some((d) => d.startsWith("exercised into RT2 at ")));

  const swap = await h.get("RT2");
  assertEquals(swap.product, {
    type: "irs",
    index: "SOFR",
    swap: {
      startYears: 0,
      tenorYears: 5,
      fixedRate: 0.005,
      direction: "pay-fixed",
      notional: 100_000_000,
    },
  });
  assertEquals(
    [swap.exercisedFrom, swap.counterparty, swap.bookedAt],
    ["RT1", "Harbourline Pensions", AFTER_EXPIRY]
  );
  assertEquals([statusOf(swap.confirmation), statusOf(swap.clearing)], ["affirmed", "pending"]);
  assertEquals(
    h.calls.booked.map((t) => t.tradeId),
    ["RT2"]
  );
});

test("[rates-lifecycle] a sold swaption the client exercises leaves us receiving fixed and losing intrinsic", async () => {
  const h = harness();
  await h.book(swaption("payer", 0.005), "sell");
  await runLifecycle(h.ctx, AFTER_EXPIRY);
  const option = await h.get("RT1");
  assert((option.exercise?.intrinsic ?? 0) < 0);
  const swap = await h.get("RT2");
  assertEquals(swap.product.type === "irs" && swap.product.swap.direction, "receive-fixed");
});

test("[rates-lifecycle] a cash swaption pays intrinsic at spot, then settles with the premium", async () => {
  const h = harness();
  await h.book(swaption("receiver", 0.2, "cash"));
  const summary = await runLifecycle(h.ctx, AFTER_EXPIRY);
  assertEquals([summary.exercised, summary.booked], [["RT1"], []], "no swap for cash settlement");

  const option = await h.get("RT1");
  assertEquals(option.state, "EXERCISED");
  const settlements = option.settlements ?? [];
  const cash = settlements.find((s) => s.kind === "exercise-cash");
  assertExists(cash);
  assert(cash.amount > 0, "a far in-the-money receiver is worth a lot");
  assertEquals(
    [cash.status, cash.payDate],
    ["pending", "2027-12-28"],
    "spot: 2 business days after expiry on Saturday 25 Dec 2027"
  );
  assertEquals(statusOf(settlements.find((s) => s.kind === "premium")), "settled");

  const later = await runLifecycle(h.ctx, Date.parse("2027-12-28T12:00:00Z"));
  assertEquals(later.settled, ["RT1"]);
  const after = (await h.get("RT1")).settlements ?? [];
  assertEquals(after.map(statusOf), ["settled", "settled"]);
});

test("[rates-lifecycle] an out-of-the-money swaption expires", async () => {
  const h = harness();
  await h.book(swaption("payer", 0.2));
  const summary = await runLifecycle(h.ctx, AFTER_EXPIRY);
  assertEquals(summary.expired, ["RT1"]);
  const option = await h.get("RT1");
  assertEquals(option.state, "EXPIRED");
  assertEquals(option.exercise?.decision, "expired");
  assertEquals(option.exercise?.intrinsic, 0);
  assert(option.events?.some((e) => e.detail.includes("vs strike 20.000%")));
});

test("[rates-lifecycle] a swap matures, and a cleared one is released at the CCP", async () => {
  const h = harness();
  const plain = await h.book(SHORT_SWAP);
  const cleared = await h.book(SHORT_SWAP);
  const result = applyClearingResult(cleared, {
    tradeId: cleared.tradeId,
    status: "cleared",
    ccpTradeId: "CCP-S00000009",
    initialMargin: 12_000,
    ts: BOOKED,
  });
  assert(result);
  await h.ctx.store.set(cleared.tradeId, result);

  const summary = await runLifecycle(h.ctx, BOOKED + 0.25 * YEAR_MS + 1);
  assertEquals(summary.matured, [plain.tradeId, cleared.tradeId]);
  assertEquals((await h.get(plain.tradeId)).state, "MATURED");
  assertEquals(h.calls.matured, [cleared.tradeId]);
});

test("[rates-lifecycle] caps reach the end of their term without a modelled settlement", async () => {
  const h = harness();
  const cap: RatesProduct = {
    type: "option",
    index: "ESTR",
    option: { instrument: "cap", tenorYears: 1, strike: 0.03, vol: 0.25 },
  };
  await h.book(cap);
  await runLifecycle(h.ctx, AFTER_EXPIRY);
  const t = await h.get("RT1");
  assertEquals(t.state, "EXPIRED");
  assert(t.events?.some((e) => e.detail === "reached the end of its term"));
});

test("[rates-lifecycle] a swap stuck pending clearing is submitted again", async () => {
  const h = harness();
  await h.book({ ...SHORT_SWAP, swap: { ...SHORT_SWAP.swap, tenorYears: 5 } });
  assertEquals((await runLifecycle(h.ctx, BOOKED + CLEARING_RETRY_MS - 1)).resubmitted, []);
  assertEquals((await runLifecycle(h.ctx, BOOKED + CLEARING_RETRY_MS)).resubmitted, ["RT1"]);
  assertEquals(h.calls.resubmitted, ["RT1"]);
});
