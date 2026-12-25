import { test } from "#veta/test";
import { assert, assertEquals, assertExists } from "#veta/test-assert";
import { buildTrades, type RatesTrade } from "../rfq/rates-book.ts";
import { confirmationText } from "../rfq/rates-confirmation.ts";
import { type LifecycleContext, nextDecisionAt, runLifecycle } from "../rfq/rates-lifecycle.ts";
import {
  bermudanSchedule,
  describeProduct,
  markProduct,
  type RatesProduct,
} from "../rfq/rates-products.ts";
import { createInMemoryRfqStore } from "../rfq/rfq-store.ts";
import { inProcessPricer } from "./rates-test-pricer.ts";

const YEAR_MS = 365 * 24 * 3_600_000;
const BOOKED = Date.parse("2026-12-25T15:00:00Z");
const at = (years: number): number => BOOKED + years * YEAR_MS;

/** A 10nc2 payer: exercisable annually from year 2 into a swap ending in year 10. */
const tenNcTwo = (strike: number, extra: Record<string, unknown> = {}): RatesProduct => ({
  type: "option",
  index: "SOFR",
  ...extra,
  option: {
    instrument: "swaption",
    side: "payer",
    expiryYears: 2,
    tenorYears: 8,
    strike,
    vol: 0.2,
    notional: 100_000_000,
    exercise: "bermudan",
  },
});

function harness() {
  let seq = 0;
  const ctx: LifecycleContext = {
    store: createInMemoryRfqStore<RatesTrade>(),
    pricer: inProcessPricer,
    nextId: () => `RT${++seq}`,
  };
  const book = async (product: RatesProduct, side: "buy" | "sell" = "buy") => {
    const [trade] = await buildTrades(
      inProcessPricer,
      { product, side, counterparty: "Harbourline Pensions", traderId: "u-7" },
      ctx.nextId,
      BOOKED
    );
    await ctx.store.set(trade.tradeId, trade);
    return trade;
  };
  const get = async (id: string) => {
    const t = await ctx.store.get(id);
    assertExists(t);
    return t;
  };
  return { ctx, book, get };
}

const decisions = (t: RatesTrade): string[] =>
  (t.events ?? []).filter((e) => e.type === "exercise-decision").map((e) => e.detail);

/** The par rate of the spot-starting swap a 10nc2 becomes on its first date. */
async function parAtFirstDate(): Promise<number> {
  const swap = { startYears: 0, tenorYears: 8, fixedRate: 0.04, fixedFrequency: 1 };
  const r = await inProcessPricer.swap({ ...swap, direction: "pay-fixed", notional: 1 });
  return r.parRate;
}

test("[rates-bermudan] described the market's way and scheduled from the first date", () => {
  const p = tenNcTwo(0.04);
  assertEquals(
    describeProduct(p, "buy"),
    "Buy USD SOFR 10nc2 payer Bermudan (annual) swaption, 4.00% strike, physical, 100m"
  );
  assert(p.type === "option");
  assertEquals(bermudanSchedule(p.option), [2, 3, 4, 5, 6, 7, 8, 9]);
  const semi = { ...p.option, exerciseEveryYears: 0.5 };
  assertEquals(bermudanSchedule(semi).length, 16);
});

test("[rates-bermudan] ageing drops passed dates and keeps the final maturity", async () => {
  const p = tenNcTwo(0.04);
  const today = await markProduct(inProcessPricer, p);
  const afterFirst = await markProduct(inProcessPricer, p, 2.5);
  const afterLast = await markProduct(inProcessPricer, p, 9.5);
  assert(today.pv > afterFirst.pv && afterFirst.pv > 0, `${today.pv} then ${afterFirst.pv}`);
  assertEquals([afterLast.matured, afterLast.pv], [true, 0]);
});

test("[rates-bermudan] a deep in-the-money payer is exercised on its first date into the co-terminal swap", async () => {
  const h = harness();
  await h.book(tenNcTwo(0.005));
  const summary = await runLifecycle(h.ctx, at(2) + 1);
  assertEquals([summary.exercised, summary.booked, summary.held], [["RT1"], ["RT2"], []]);
  const option = await h.get("RT1");
  assertEquals(option.state, "EXERCISED");
  assertEquals(option.exercise?.at, at(2));
  const swap = await h.get("RT2");
  assert(swap.product.type === "irs");
  assertEquals(swap.product.swap.tenorYears, 8, "ends with the Bermudan's final maturity");
  assertEquals(swap.bookedAt, at(2));
});

test("[rates-bermudan] a slightly in-the-money payer is held: the later dates are worth more", async () => {
  const h = harness();
  await h.book(tenNcTwo((await parAtFirstDate()) - 0.001));
  const summary = await runLifecycle(h.ctx, at(2) + 1);
  assertEquals([summary.held, summary.exercised], [["RT1"], []]);
  const t = await h.get("RT1");
  assertEquals([t.state, t.exerciseCheckedThrough], ["LIVE", at(2)]);
  assertEquals(nextDecisionAt(t), at(3));
  const [detail] = decisions(t);
  assert(detail.startsWith("not exercised on 2028-12-24: exercising worth USD "), detail);
  assert(!detail.includes("worth USD 0.00 to the holder"), "exercising was worth something");
});

test("[rates-bermudan] an out-of-the-money payer is held on each date, then expires after the last", async () => {
  const h = harness();
  await h.book(tenNcTwo(0.15));
  await runLifecycle(h.ctx, at(5) + 1);
  assertEquals(decisions(await h.get("RT1")).length, 4, "years 2, 3, 4 and 5");
  const summary = await runLifecycle(h.ctx, at(9.5));
  assertEquals(summary.expired, ["RT1"]);
  const t = await h.get("RT1");
  assertEquals([t.state, decisions(t).length], ["EXPIRED", 7]);
});

test("[rates-bermudan] a cash Bermudan pays intrinsic at spot after the exercise date", async () => {
  const h = harness();
  await h.book(tenNcTwo(0.005, { settlement: "cash" }));
  await runLifecycle(h.ctx, at(2) + 1);
  const t = await h.get("RT1");
  const cash = (t.settlements ?? []).find((s) => s.kind === "exercise-cash");
  assertExists(cash);
  assert(cash.amount > 0);
  assertEquals(
    cash.payDate,
    "2028-12-26",
    "two business days after Sunday 24 Dec 2028: Monday, Tuesday"
  );
});

test("[rates-bermudan] the holder's choice decides a Bermudan we sold", async () => {
  const h = harness();
  await h.book(tenNcTwo(0.005), "sell");
  await runLifecycle(h.ctx, at(2) + 1);
  const swap = await h.get("RT2");
  assert(swap.product.type === "irs");
  assertEquals(swap.product.swap.direction, "receive-fixed");
  assert(((await h.get("RT1")).exercise?.intrinsic ?? 0) < 0);
});

test("[rates-bermudan] the confirmation lists every exercise date and the co-terminal swap", async () => {
  const h = harness();
  const t = await h.book(tenNcTwo(0.04));
  const lines = confirmationText(t)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " "));
  assert(
    lines.includes(
      "Exercise Bermudan, on 2028-12-25, 2029-12-25, 2030-12-25, 2031-12-25, 2032-12-25, 2033-12-25, 2034-12-25, 2035-12-25"
    ),
    lines.join("\n")
  );
  assert(
    lines.includes(
      "Underlying swap SOFR OIS from exercise to 2036-12-25 (co-terminal), fixed 4.0000%"
    )
  );
});
