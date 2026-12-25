import { test } from "#veta/test";
import { assert, assertEquals, assertExists } from "#veta/test-assert";
import { addYears, confirmationText } from "../rfq/rates-confirmation.ts";
import {
  addBusinessDays,
  affirm,
  applyClearingResult,
  type Booked,
  postTradeFor,
  settleDue,
} from "../rfq/rates-post-trade.ts";
import type { RatesProduct } from "../rfq/rates-products.ts";

const FRI = Date.parse("2026-12-25T15:00:00Z");

const SWAPTION: RatesProduct = {
  type: "option",
  index: "SOFR",
  settlement: "cash",
  option: {
    instrument: "swaption",
    side: "receiver",
    expiryYears: 1,
    tenorYears: 5,
    strike: 0.035,
    vol: 0.2,
    notional: 50_000_000,
  },
};

const SWAP: RatesProduct = {
  type: "irs",
  index: "SONIA",
  swap: {
    startYears: 0,
    tenorYears: 10,
    fixedRate: 0.041,
    direction: "receive-fixed",
    notional: 25_000_000,
  },
};

const booked = (over: Partial<Booked> = {}): Booked => ({
  tradeId: "RT1",
  product: SWAPTION,
  side: "buy",
  bookedPv: 812_345.67,
  bookedAt: FRI,
  ...over,
});

test("[rates-post-trade] business days skip weekends and spot dates follow the index", () => {
  assertEquals(addBusinessDays(FRI, 0), "2026-12-25");
  assertEquals(addBusinessDays(FRI, 1), "2026-12-28");
  assertEquals(addBusinessDays(FRI, 2), "2026-12-29");
  assertEquals(addYears("2026-12-29", 5), "2031-12-29");
  assertEquals(addYears("2026-12-29", 0.25), "2027-03-29");
});

test("[rates-post-trade] a ticket option is issued for affirmation and pays its premium at spot", () => {
  const p = postTradeFor(booked());
  assertEquals(p.confirmation, { status: "issued", issuedAt: FRI });
  assertEquals(p.clearing, undefined, "options stay bilateral");
  assertEquals(p.settlements, [
    {
      id: "RT1-PREM",
      kind: "premium",
      amount: -812_345.67,
      currency: "USD",
      payDate: "2026-12-29",
      status: "pending",
    },
  ]);
  assertEquals(
    p.events.map((e) => e.type),
    ["booked", "confirmation"]
  );
});

test("[rates-post-trade] selling an option receives the premium", () => {
  const p = postTradeFor(booked({ side: "sell", bookedPv: -400_000 }));
  assertEquals(p.settlements[0].amount, 400_000);
});

test("[rates-post-trade] electronic trades are affirmed and swaps go to clearing", () => {
  const rfq = postTradeFor(booked({ rfqId: "RR1" }));
  assertEquals(rfq.confirmation.status, "affirmed");
  assertEquals(rfq.confirmation.affirmedBy, "electronic match");

  const hedge = postTradeFor(booked({ product: SWAP, hedgeFor: "RT1", bookedPv: 0 }));
  assertEquals(hedge.confirmation.status, "affirmed");
  assertEquals(hedge.clearing, { status: "pending", ccp: "VETA-CCP", submittedAt: FRI });
  assertEquals(hedge.settlements, [], "an at-par swap has no upfront payment");
  assertEquals(hedge.events.at(-1)?.detail, "submitted to VETA-CCP");

  const exercised = postTradeFor(booked({ product: SWAP, exercisedFrom: "RT0", bookedPv: 52_000 }));
  assertEquals(exercised.settlements, [], "a swap from exercise has no premium");
  assertEquals(exercised.events[0].detail, "exercise of RT0");
});

const withPost = (over: Partial<Booked> = {}) => {
  const b = booked(over);
  return { ...b, ...postTradeFor(b) };
};

test("[rates-post-trade] affirming an issued confirmation once", () => {
  const t = withPost();
  const affirmed = affirm(t, "ops-anna", FRI + 60_000);
  assertEquals(affirmed?.confirmation, {
    status: "affirmed",
    issuedAt: FRI,
    affirmedAt: FRI + 60_000,
    affirmedBy: "ops-anna",
  });
  assertEquals(affirmed?.events?.at(-1)?.detail, "confirmation affirmed by ops-anna");
  assertEquals(affirm(affirmed ?? t, "ops-anna", FRI), null);
});

/** The detail of a trade's latest event. */
const lastDetail = (t: { events?: { detail: string }[] }): string | undefined =>
  t.events?.at(-1)?.detail;

test("[rates-post-trade] clearing results update the swap and are logged", () => {
  const swap = withPost({ product: SWAP, bookedPv: 0 });
  const cleared = applyClearingResult(swap, {
    tradeId: "RT1",
    status: "cleared",
    ccpTradeId: "CCP-S00000001",
    initialMargin: 1_234_567.8,
    ts: FRI + 5,
  });
  assertExists(cleared);
  assertEquals(cleared.clearing, {
    status: "cleared",
    ccp: "VETA-CCP",
    submittedAt: FRI,
    ccpTradeId: "CCP-S00000001",
    initialMargin: 1_234_567.8,
    clearedAt: FRI + 5,
  });
  assertEquals(lastDetail(cleared), "cleared at VETA-CCP as CCP-S00000001, initial margin 1234568");

  const rejected = applyClearingResult(swap, {
    tradeId: "RT1",
    status: "rejected",
    reason: "dv01 is required",
    ts: FRI,
  });
  assertExists(rejected);
  assertEquals(rejected.clearing, {
    status: "rejected",
    ccp: "VETA-CCP",
    submittedAt: FRI,
    reason: "dv01 is required",
  });
  assertEquals(lastDetail(rejected), "rejected by VETA-CCP: dv01 is required");

  const terminated = applyClearingResult(cleared, {
    tradeId: "RT1",
    status: "terminated",
    ts: FRI + 9,
  });
  assertExists(terminated);
  assertEquals(
    terminated.clearing,
    { ...cleared.clearing, status: "terminated" },
    "termination keeps the CCP trade id and clearing date"
  );
  assertEquals(lastDetail(terminated), "terminated at VETA-CCP: matured");

  assertEquals(applyClearingResult(withPost(), { tradeId: "RT1", status: "cleared", ts: 0 }), null);
});

test("[rates-post-trade] payments settle on their pay date, not before", () => {
  const t = withPost();
  assertEquals(settleDue(t, Date.parse("2026-12-28T23:00:00Z")), null);
  const settled = settleDue(t, Date.parse("2026-12-29T00:30:00Z"));
  assertEquals(settled?.settlements?.[0].status, "settled");
  assertEquals(settled?.events?.at(-1)?.detail, "premium paid: USD 812345.67");
  assertEquals(settleDue(settled ?? t, Date.parse("2027-01-05T00:00:00Z")), null);
});

/** The confirmation has this "Label  value" line, whatever the alignment. */
const hasLine = (text: string, line: string): boolean =>
  text.split("\n").some((l) => l.replace(/\s+/g, " ") === line.replace(/\s+/g, " "));

const confirmable = (over: Partial<Booked> = {}, extra: Record<string, unknown> = {}) => ({
  ...withPost(over),
  description: "described",
  counterparty: "Harbourline Pensions",
  book: "RATES-VOL",
  ...extra,
});

test("[rates-confirmation] a swaption confirmation shows parties, exercise, premium and clearing", () => {
  const text = confirmationText(confirmable({}, { tradedLevel: "162.5 bp" }));
  assert(text.startsWith("CONFIRMATION RT1\n"));
  for (const line of [
    "Trade date        2026-12-25",
    "Parties           VETA Rates Desk (book RATES-VOL) and Harbourline Pensions",
    "Dealt level       162.5 bp",
    "Buyer             VETA Rates Desk",
    "Seller            Harbourline Pensions",
    "Option type       Receiver swaption",
    "Exercise          European, expiry 2027-12-25",
    "Settlement        Cash settled at intrinsic value",
    "Underlying swap   5y SOFR OIS from expiry, fixed 3.5000%",
    "Notional          USD 50,000,000.00",
    "Premium           USD 812,345.67 paid by VETA Rates Desk on 2026-12-29",
    "Clearing          Uncleared, bilateral under ISDA Master Agreement and CSA",
    "Status            Issued, awaiting affirmation",
  ]) {
    assert(hasLine(text, line), `missing "${line}" in\n${text}`);
  }
});

test("[rates-confirmation] a swap confirmation shows dates, legs and the CCP", () => {
  const text = confirmationText(
    confirmable({ product: SWAP, bookedPv: 0, rfqId: "RR4" }, { book: "RATES-SWAPS" })
  );
  for (const line of [
    "Effective date        2026-12-25",
    "Termination date      2036-12-25",
    "Fixed rate payer      Harbourline Pensions",
    "Fixed rate            4.1000%",
    "Fixed leg             Annual, ACT/365F",
    "Floating rate option  SONIA compounded in arrears, ACT/365F",
    "Clearing              VETA-CCP (pending)",
    "Status                Affirmed by electronic match",
  ]) {
    assert(hasLine(text, line), `missing "${line}" in\n${text}`);
  }
  assert(!text.includes("Premium"));
});

test("[rates-confirmation] caps and strategies show their term and strike", () => {
  const cap: RatesProduct = {
    type: "option",
    index: "ESTR",
    option: { instrument: "cap", tenorYears: 3, strike: 0.03, vol: 0.25, notional: 20_000_000 },
  };
  const capText = confirmationText(confirmable({ product: cap, side: "sell", bookedPv: -90_000 }));
  assert(hasLine(capText, "Term       Maturity 2029-12-25"), capText);
  assert(hasLine(capText, "Buyer      Harbourline Pensions"), capText);
  assert(
    hasLine(capText, "Premium    EUR 90,000.00 paid by Harbourline Pensions on 2026-12-29"),
    capText
  );

  const straddle: RatesProduct = {
    type: "strategy",
    index: "SOFR",
    strategy: {
      family: "swaption",
      strategy: "straddle",
      expiryYears: 2,
      tenorYears: 10,
      strike: 0.04,
      vol: 0.2,
    },
  };
  const strategyText = confirmationText(confirmable({ product: straddle }));
  assert(hasLine(strategyText, "Term       Expiry 2028-12-25"), strategyText);
  assert(hasLine(strategyText, "Notional   10m"), strategyText);
});
