import { test } from "#veta/test";
import { assert, assertAlmostEquals, assertEquals } from "#veta/test-assert";
import { buildTrades, positionsFor, validateBookTradeRequest } from "../rfq/rates-book.ts";
import {
  deltaHedge,
  describeProduct,
  markProduct,
  type RatesProduct,
  shortAmount,
  validateProduct,
} from "../rfq/rates-products.ts";
import { inProcessPricer as pricer } from "./rates-test-pricer.ts";

const DAY_MS = 86_400_000;

const PAYER: RatesProduct = {
  type: "option",
  index: "SOFR",
  settlement: "physical",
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

const IRS: RatesProduct = {
  type: "irs",
  index: "SONIA",
  swap: {
    startYears: 0,
    tenorYears: 10,
    fixedRate: 0.04,
    direction: "receive-fixed",
    notional: 50_000_000,
  },
};

const CAP: RatesProduct = {
  type: "option",
  index: "ESTR",
  option: { instrument: "cap", tenorYears: 5, strike: 0.045, vol: 0.25, notional: 25_000_000 },
};

const COLLAR: RatesProduct = {
  type: "strategy",
  index: "SOFR",
  strategy: {
    family: "capfloor",
    strategy: "collar",
    tenorYears: 5,
    strike: 0.04,
    vol: 0.25,
    notional: 10_000_000,
  },
};

const BOND_CALL: RatesProduct = {
  type: "option",
  index: "SOFR",
  option: {
    instrument: "bond-option",
    side: "call",
    expiryYears: 1,
    tenorYears: 9,
    strike: 99,
    vol: 0.06,
    notional: 10_000_000,
  },
};

let seq = 0;
const nextId = () => `RT${++seq}`;

test("descriptions read like a term sheet line", async () => {
  assertEquals(
    describeProduct(PAYER, "buy"),
    "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m"
  );
  assertEquals(describeProduct(IRS, "buy"), "GBP SONIA 10y OIS, receive fixed 4.000%, 50m");
  assertEquals(describeProduct(CAP, "sell"), "Sell EUR €STR 5y cap, 4.50% strike, 25m");
  assertEquals(describeProduct(COLLAR, "buy"), "Buy USD SOFR 5y cap/floor collar, 4.00%, 10m");
  assertEquals(
    describeProduct(BOND_CALL, "buy"),
    "Buy 1y call on 9y 4.50% bond, strike 99.00, 10m"
  );
  assertEquals(
    describeProduct(
      { ...IRS, swap: { ...IRS.swap, startYears: 2, direction: "pay-fixed" } },
      "buy"
    ),
    "GBP SONIA 2y×10y OIS, pay fixed 4.000%, 50m"
  );
});

test("shortAmount", async () => {
  assertEquals(shortAmount(2_500_000_000), "2.5bn");
  assertEquals(shortAmount(69_290_000), "69.29m");
  assertEquals(shortAmount(250_000), "250k");
  assertEquals(shortAmount(500), "500");
});

test("product validation", async () => {
  assertEquals(validateProduct(PAYER), null);
  assertEquals(validateProduct(IRS), null);
  assertEquals(validateProduct(COLLAR), null);
  assertEquals(validateProduct(null), "product is required");
  assertEquals(
    validateProduct({ type: "future" }),
    "product.type must be one of irs, option, strategy"
  );
  assertEquals(
    validateProduct({ ...PAYER, index: "LIBOR" }),
    "index must be one of SOFR, SONIA, ESTR"
  );
  assertEquals(
    validateProduct({ ...PAYER, settlement: "both" }),
    "settlement must be physical or cash"
  );
  assertEquals(validateProduct({ type: "irs", index: "SOFR" }), "swap terms are required");
  assertEquals(validateProduct({ type: "option", index: "SOFR" }), "option terms are required");
  assertEquals(validateProduct({ type: "strategy", index: "SOFR" }), "strategy terms are required");
});

test("booking request validation", async () => {
  assertEquals(validateBookTradeRequest({ product: PAYER, side: "buy" }), null);
  assertEquals(
    validateBookTradeRequest({ product: PAYER, side: "hold" as never }),
    "side must be buy or sell"
  );
  assert(
    validateBookTradeRequest({ product: PAYER, book: "FX" })?.startsWith("book must be one of")
  );
  assertEquals(
    validateBookTradeRequest({ product: PAYER, counterparty: "  " }),
    "counterparty must not be empty"
  );
});

test("a booked trade carries its mark; selling flips the sign", async () => {
  const [bought] = await buildTrades(
    pricer,
    { product: PAYER, side: "buy", traderId: "u1" },
    nextId,
    0
  );
  const [sold] = await buildTrades(pricer, { product: PAYER, side: "sell" }, nextId, 0);
  assert(bought.bookedPv > 0);
  assertAlmostEquals(sold.bookedPv, -bought.bookedPv, 1e-6);
  assertEquals(bought.book, "RATES-VOL");
  assertEquals(bought.counterparty, "Street");
  assertEquals(bought.traderId, "u1");
  assertEquals(bought.premiumUnit, "bp");
  assertEquals(sold.description.startsWith("Sell "), true);
});

test("swaps are booked to the swaps desk with no side of their own", async () => {
  const [swap] = await buildTrades(
    pricer,
    { product: IRS, side: "sell", counterparty: " Acme Pension " },
    nextId,
    0
  );
  assertEquals(swap.side, "buy");
  assertEquals(swap.book, "RATES-SWAPS");
  assertEquals(swap.counterparty, "Acme Pension");
  assertEquals(swap.premiumUnit, "rate");
});

test("delta hedge offsets the option's dv01 with a par forward swap", async () => {
  const trades = await buildTrades(
    pricer,
    { product: PAYER, side: "buy", deltaHedge: true },
    nextId,
    0
  );
  assertEquals(trades.length, 2);
  const hedge = trades[1];
  assertEquals(hedge.book, "RATES-HEDGE");
  assertEquals(hedge.hedgeFor, trades[0].tradeId);
  assert(hedge.product.type === "irs");
  if (hedge.product.type !== "irs") return;
  assertEquals(hedge.product.swap.direction, "receive-fixed");
  assertEquals(hedge.product.swap.startYears, 1);
  assertAlmostEquals(hedge.bookedPv, 0, 1e-3);
  const optionDv01 = (await markProduct(pricer, PAYER)).dv01;
  const net = (await positionsFor(pricer, trades, 0)).totals.dv01;
  assert(Math.abs(net) < Math.abs(optionDv01) * 0.01);
});

test("bad terms fail in the pricer with its message", async () => {
  const bad: RatesProduct = { ...PAYER, option: { ...PAYER.option, vol: -1 } };
  const err = await buildTrades(pricer, { product: bad }, nextId, 0).catch((e: Error) => e);
  assertEquals((err as Error).message, "vol must be a positive number");
});

test("cap hedges with a spot swap; a short bond call hedges by receiving", async () => {
  const cap = await deltaHedge(pricer, CAP, (await markProduct(pricer, CAP)).dv01);
  assert(
    cap?.type === "irs" && cap.swap.startYears === 0 && cap.swap.direction === "receive-fixed"
  );
  const bond = await deltaHedge(pricer, BOND_CALL, -(await markProduct(pricer, BOND_CALL)).dv01);
  assert(bond?.type === "irs" && bond.swap.direction === "receive-fixed");
  assertEquals(await deltaHedge(pricer, IRS, 1e6), null);
  assertEquals(await deltaHedge(pricer, PAYER, 0.1), null);
});

test("positions re-mark for time and add up by book", async () => {
  const trades = [
    ...(await buildTrades(pricer, { product: PAYER, side: "buy", deltaHedge: true }, nextId, 0)),
    ...(await buildTrades(pricer, { product: IRS }, nextId, 0)),
    { ...(await buildTrades(pricer, { product: CAP }, nextId, 0))[0], state: "CANCELLED" as const },
  ];
  const today = await positionsFor(pricer, trades, 0);
  assertEquals(today.rows.length, 3);
  assertAlmostEquals(today.totals.pnl, 0, 1e-6);
  assertEquals(
    today.byBook.map((b) => [b.book, b.trades]),
    [
      ["RATES-HEDGE", 1],
      ["RATES-SWAPS", 1],
      ["RATES-VOL", 1],
    ]
  );
  const later = await positionsFor(pricer, trades, 30 * DAY_MS);
  const option = later.rows.find((r) => r.tradeId === trades[0].tradeId);
  assert(option !== undefined && option.pnl < 0, "a long option loses time value");
  assertAlmostEquals(
    later.totals.pnl,
    later.rows.reduce((s, r) => s + r.pnl, 0),
    1e-6
  );
});

test("expired and run-off products mark at zero", async () => {
  assertEquals((await markProduct(pricer, PAYER, 1.5)).matured, true);
  assertEquals((await markProduct(pricer, CAP, 4.8)).pv, 0);
  assertEquals((await markProduct(pricer, IRS, 10)).matured, true);
  assertEquals((await markProduct(pricer, COLLAR, 1)).matured, false);
  const aged = await markProduct(pricer, { ...IRS, swap: { ...IRS.swap, startYears: 1 } }, 2);
  assertEquals(aged.matured, false);
});
