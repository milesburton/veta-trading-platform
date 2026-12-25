import { test } from "#veta/test";
import { assert, assertEquals, assertExists } from "#veta/test-assert";
import { buildTrades, type RatesTrade } from "../rfq/rates-book.ts";
import { clearingSubmission, recordClearingResult, terminationFor } from "../rfq/rates-clearing.ts";
import type { RatesProduct } from "../rfq/rates-products.ts";
import { createInMemoryRfqStore } from "../rfq/rfq-store.ts";
import { inProcessPricer } from "./rates-test-pricer.ts";

const NOW = Date.parse("2026-12-25T15:00:00Z");

const SWAP: RatesProduct = {
  type: "irs",
  index: "SONIA",
  swap: {
    startYears: 0,
    tenorYears: 5,
    fixedRate: 0.04,
    direction: "pay-fixed",
    notional: 25_000_000,
  },
};

const CAP: RatesProduct = {
  type: "option",
  index: "SOFR",
  option: { instrument: "cap", tenorYears: 3, strike: 0.03, vol: 0.25 },
};

async function booked(product: RatesProduct): Promise<RatesTrade> {
  const [trade] = await buildTrades(
    inProcessPricer,
    { product, side: "buy", counterparty: "Northgate Capital", traderId: "u-4" },
    () => "RT1",
    NOW
  );
  return trade;
}

test("[rates-clearing] a pending swap is submitted with today's DV01 and PV", async () => {
  const sub = await clearingSubmission(inProcessPricer, await booked(SWAP), NOW);
  assert(sub);
  assertEquals(sub.tradeId, "RT1");
  assertEquals(sub.userId, "u-4");
  assertEquals(sub.counterparty, "Northgate Capital");
  assertEquals(sub.currency, "GBP");
  assertEquals(sub.swap.notional, 25_000_000);
  assert(sub.dv01 !== 0 && Number.isFinite(sub.dv01));
  assertEquals(sub.ts, NOW);
});

test("[rates-clearing] options and swaps no longer pending are not submitted", async () => {
  assertEquals(await clearingSubmission(inProcessPricer, await booked(CAP), NOW), null);
  const swap = await booked(SWAP);
  const cleared: RatesTrade = { ...swap, clearing: { ...swap.clearing!, status: "cleared" } };
  assertEquals(await clearingSubmission(inProcessPricer, cleared, NOW), null);
});

test("[rates-clearing] only a swap with a CCP trade id can be terminated", async () => {
  const swap = await booked(SWAP);
  assertEquals(terminationFor(swap, "matured", NOW), null);
  const cleared: RatesTrade = {
    ...swap,
    clearing: { ...swap.clearing!, status: "cleared", ccpTradeId: "CCP-S00000001" },
  };
  assertEquals(terminationFor(cleared, "matured", NOW), {
    tradeId: "RT1",
    ccpTradeId: "CCP-S00000001",
    userId: "u-4",
    reason: "matured",
    ts: NOW,
  });
});

test("[rates-clearing] a clearing result is recorded on its trade; junk is ignored", async () => {
  const store = createInMemoryRfqStore<RatesTrade>();
  await store.set("RT1", await booked(SWAP));
  await recordClearingResult(store, "not a result");
  await recordClearingResult(store, { tradeId: "RT404", status: "cleared", ts: NOW });
  await recordClearingResult(store, {
    tradeId: "RT1",
    status: "cleared",
    ccpTradeId: "CCP-S00000002",
    initialMargin: 600_000,
    ts: NOW + 1,
  });
  const t = await store.get("RT1");
  assertExists(t);
  assertEquals(t.clearing, {
    status: "cleared",
    ccp: "VETA-CCP",
    submittedAt: NOW,
    ccpTradeId: "CCP-S00000002",
    initialMargin: 600_000,
    clearedAt: NOW + 1,
  });
  assertEquals((t.events ?? []).at(-1), {
    at: NOW + 1,
    type: "clearing",
    detail: "cleared at VETA-CCP as CCP-S00000002, initial margin 600000",
  });
  assertEquals(await store.get("RT404"), undefined);
});
