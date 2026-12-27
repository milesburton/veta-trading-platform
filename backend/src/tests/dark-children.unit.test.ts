import type { OrderChild } from "#veta/schemas/orders";
import { test } from "#veta/test";
import { assertEquals, assertExists } from "#veta/test-assert";
import {
  admitDarkChild,
  CONTRA_ID,
  type ContraConfig,
  contraChance,
  contraConfigFrom,
  contraFill,
  contraQty,
  isDarkChild,
} from "../dark-pool/dark-children.ts";
import {
  buildFixExecution,
  buildOrdersFilled,
  type DarkOrder,
  matchSymbol,
} from "../dark-pool/dark-pool-matching.ts";

const NOW = 1_700_000_000_000;

const child = (overrides: Partial<OrderChild> = {}): OrderChild => ({
  childId: "ord-1-liquidity_seeking-1",
  parentOrderId: "ord-1",
  userId: "alice",
  algo: "LIQUIDITY_SEEKING",
  asset: "AAPL",
  side: "BUY",
  quantity: 2_000,
  limitPrice: 100.05,
  expiresAt: NOW + 5_000,
  minQty: 500,
  marketType: "dark",
  venue: "DARK1",
  ts: NOW,
  ...overrides,
});

const admitted = (overrides: Partial<OrderChild> = {}): DarkOrder => {
  const order = admitDarkChild(child(overrides), NOW, 60_000);
  assertExists(order);
  return order;
};

const parent = (overrides: Partial<DarkOrder> = {}): DarkOrder => ({
  orderId: "blk-1",
  userId: "bob",
  asset: "AAPL",
  side: "SELL",
  quantity: 20_000,
  remainingQty: 20_000,
  limitPrice: 99,
  admittedAt: NOW - 1_000,
  deadlineAt: NOW + 30_000,
  strategy: "LIMIT",
  ...overrides,
});

const ids = () => {
  let n = 0;
  return () => `DX${++n}`;
};

const match = (buys: DarkOrder[], sells: DarkOrder[]) =>
  matchSymbol({ buys, sells }, "AAPL", 100, NOW, ids(), () => "2026-12-29");

const CONTRA: ContraConfig = {
  enabled: true,
  rate: 0.1,
  liquidVolumePerMinute: 50_000,
  sizeMinutes: 0.1,
};

/** A fixed sequence of random draws. */
const draws =
  (...values: number[]) =>
  () =>
    values.shift() ?? 0.5;

test("[dark-children] only dark children are the pool's", () => {
  assertEquals(isDarkChild(child()), true);
  assertEquals(isDarkChild(child({ marketType: "lit" })), false);
  assertEquals(isDarkChild(child({ marketType: undefined })), false);
});

test("[dark-children] a child rests until its own expiry, capped at the maximum rest", () => {
  const order = admitted();
  assertEquals(
    [order.orderId, order.deadlineAt, order.minQty],
    [child().childId, NOW + 5_000, 500]
  );
  assertEquals(order.child?.parentOrderId, "ord-1");
  assertEquals(admitted({ expiresAt: NOW + 600_000 }).deadlineAt, NOW + 60_000);
  assertEquals(admitted({ expiresAt: undefined }).deadlineAt, NOW + 60_000);
});

test("[dark-children] a child without a limit price or already expired is not admitted", () => {
  assertEquals(admitDarkChild(child({ limitPrice: undefined }), NOW, 60_000), null);
  assertEquals(admitDarkChild(child({ expiresAt: NOW }), NOW, 60_000), null);
});

test("[dark-children] a child crosses a resting block at the mid, reported under its own ids", () => {
  const order = admitted();
  const block = parent();
  const [fill] = match([order], [block]);
  assertExists(fill);
  assertEquals([fill.matchedQty, fill.midPrice, order.remainingQty], [2_000, 100, 0]);

  const filled = buildOrdersFilled(fill, "BUY", order);
  assertEquals(
    [filled.childId, filled.parentOrderId, filled.algo, filled.venue, filled.liquidityFlag],
    [child().childId, "ord-1", "LIQUIDITY_SEEKING", "DARK1", "CROSS"]
  );
  const fix = buildFixExecution(fill, "BUY", order);
  assertEquals([fix.clOrdId, fix.origClOrdId], [child().childId, "ord-1"]);
  assertEquals(buildOrdersFilled(fill, "SELL", block).childId, `blk-1-dark-${NOW}`);
});

test("[dark-children] a cross smaller than either side's minimum does not happen", () => {
  assertEquals(match([admitted()], [parent({ remainingQty: 400 })]).length, 0);
  const small = parent({ minQty: 5_000 });
  assertEquals(match([admitted()], [small]).length, 0, "the block wants at least 5,000");
  assertEquals(match([admitted({ quantity: 300 })], [small]).length, 0);
  assertEquals(match([admitted({ minQty: undefined })], [parent({ remainingQty: 400 })]).length, 1);
});

test("[dark-children] a child never crosses another order of the same user", () => {
  assertEquals(match([admitted()], [parent({ userId: "alice" })]).length, 0);
  const twoParents = match(
    [parent({ side: "BUY", limitPrice: 101 })],
    [parent({ orderId: "blk-2" })]
  );
  assertEquals(twoParents.length, 1, "parents of one user still cross, as before");
});

test("[dark-children] simulated contra arrives more often in liquid symbols", () => {
  assertEquals(contraChance(50_000, CONTRA), 0.1);
  assertEquals(contraChance(500_000, CONTRA), 0.1, "capped at the full rate");
  assertEquals(contraChance(12_500, CONTRA), 0.05);
  assertEquals(contraChance(0, CONTRA), 0);
});

test("[dark-children] simulated contra fills a child at the mid, in pieces of at least its minimum", () => {
  const order = admitted();
  // Arrives (0.05 < 0.1); size -ln(1 - 0.5) * 50,000 * 0.1 = 3,465, capped at the 2,000 left.
  assertEquals(contraQty(order, 100, 50_000, NOW, CONTRA, draws(0.05, 0.5)), 2_000);
  assertEquals(contraQty(order, 100, 50_000, NOW, CONTRA, draws(0.2, 0.5)), 0, "none arrived");
  // Size -ln(1 - 0.05) * 5,000 = 256, below the 500 minimum.
  assertEquals(contraQty(order, 100, 50_000, NOW, CONTRA, draws(0.05, 0.05)), 0);
});

test("[dark-children] simulated contra respects the limit, the deadline, the switch and parents", () => {
  const take = (order: DarkOrder, config = CONTRA, now = NOW) =>
    contraQty(order, 100, 50_000, now, config, draws(0, 0.9));
  assertEquals(take(admitted()) > 0, true);
  assertEquals(take(admitted({ limitPrice: 99.9 })), 0, "buy limit below the mid");
  assertEquals(take(admitted({ side: "SELL", limitPrice: 100.1 })), 0, "sell limit above the mid");
  assertEquals(take(admitted({ side: "SELL", limitPrice: 99.9 })) > 0, true);
  assertEquals(take(admitted(), CONTRA, NOW + 5_000), 0, "past its deadline");
  assertEquals(take(admitted(), { ...CONTRA, enabled: false }), 0);
  assertEquals(take(parent({ side: "BUY", limitPrice: 101 })), 0, "only children meet contra");
});

test("[dark-children] a contra fill names the simulated counterparty on the other side", () => {
  const buy = contraFill(admitted(), 800, 100, "DX9", "2026-12-29", NOW);
  assertEquals(
    [buy.buyOrderId, buy.sellOrderId, buy.buyUserId, buy.sellUserId],
    [child().childId, CONTRA_ID, "alice", undefined]
  );
  assertEquals([buy.matchedQty, buy.contra], [800, true]);
  const sell = contraFill(admitted({ side: "SELL" }), 800, 100, "DX9", "2026-12-29", NOW);
  assertEquals([sell.buyOrderId, sell.sellOrderId], [CONTRA_ID, child().childId]);
});

test("[dark-children] simulated contra is on unless switched off, with tunable rates", () => {
  assertEquals(contraConfigFrom({}), {
    enabled: true,
    rate: 0.08,
    liquidVolumePerMinute: 50_000,
    sizeMinutes: 0.1,
  });
  const tuned = contraConfigFrom({
    DARK_POOL_SIM_CONTRA: "false",
    DARK_POOL_CONTRA_RATE: "0.2",
    DARK_POOL_CONTRA_LIQUID_VOLUME: "10000",
    DARK_POOL_CONTRA_SIZE_MINUTES: "0.5",
  });
  assertEquals(tuned, {
    enabled: false,
    rate: 0.2,
    liquidVolumePerMinute: 10_000,
    sizeMinutes: 0.5,
  });
});
