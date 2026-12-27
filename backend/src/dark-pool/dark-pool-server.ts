import "#veta/bootstrap";
import { createExecIdGenerator } from "#veta/exec-id";
/**
 * Dark Pool ATS (Alternative Trading System).
 * See platform/dark-pool for midpoint matching, residual handling, and
 * the pre-trade transparency policy.
 */
import { CORS_HEADERS, corsOptions, json, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createConsumer, createProducer } from "#veta/messaging";
import type { ChildDoneReason, OrderCancelled, OrderChild } from "#veta/schemas/orders";
import { OrderCancelledSchema, OrderChildSchema } from "#veta/schemas/orders";
import { settlementDate } from "#veta/settlement";
import { cancellationApplies, createCancellationTracker } from "../lib/cancellation-tracker.ts";
import { childDoneEvent } from "../lib/child-done.ts";
import {
  admitDarkChild,
  contraConfigFrom,
  contraFill,
  contraQty,
  isDarkChild,
} from "./dark-children.ts";
import {
  buildFixExecution,
  buildOrdersFilled,
  type DarkFill,
  type DarkOrder,
  matchSymbol,
  type SymbolPool,
} from "./dark-pool-matching.ts";

const PORT = Number(process.env.DARK_POOL_PORT) || 5_027;
const VERSION = process.env.COMMIT_SHA || "dev";
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5_000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const MATCH_CYCLE_MS = Number(process.env.MATCH_CYCLE_MS) || 500;
const EXPIRY_SWEEP_MS = Number(process.env.EXPIRY_SWEEP_MS) || 2_000;
const ORDER_TIMEOUT_MS = Number(process.env.ORDER_TIMEOUT_MS) || 30_000;
const DARK_POOL_MIN_BLOCK = Number(process.env.DARK_POOL_MIN_BLOCK) || 10_000;
const RESIDUAL_ACTION = process.env.RESIDUAL_ACTION || "reroute";
const DARK_CHILD_MAX_REST_MS = Number(process.env.DARK_CHILD_MAX_REST_MS) || 60_000;
const CONTRA = contraConfigFrom(process.env);

interface RoutedOrder {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  userRole?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  limitPrice: number;
  expiresAt?: number;
  strategy: string;
  algoParams?: Record<string, unknown>;
  instrumentType?: string;
  desk?: string;
  marketType?: string;
  destinationVenue?: string;
  ts: number;
}

const orderBook = new Map<string, SymbolPool>();
const nextExecId = createExecIdGenerator("DX");
let totalMatchedToday = 0;
let totalMatchedAllTime = 0;
let todayDateUtc = new Date().toISOString().slice(0, 10);

function getOrCreatePool(asset: string): SymbolPool {
  let pool = orderBook.get(asset);
  if (!pool) {
    pool = { buys: [], sells: [] };
    orderBook.set(asset, pool);
  }
  return pool;
}

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("dark-pool").catch((err) => {
  logger.warn("Redpanda unavailable, executions will not be published", { err });
  return null;
});

function addToPool(order: DarkOrder): void {
  const pool = getOrCreatePool(order.asset);
  if (order.side === "BUY") pool.buys.push(order);
  else pool.sells.push(order);
}

const forDarkPool = (order: RoutedOrder): boolean =>
  [order.destinationVenue === "DARK1", order.marketType === "dark"].every(Boolean);

const isWellFormed = (order: RoutedOrder): boolean =>
  [order.asset, order.side, order.quantity, order.limitPrice].every(Boolean);

function rejection(order: RoutedOrder): string | null {
  if (!isWellFormed(order)) return "missing required fields";
  return order.quantity < DARK_POOL_MIN_BLOCK
    ? `qty ${order.quantity} below min block ${DARK_POOL_MIN_BLOCK}`
    : null;
}

const darkOrderFromRouted = (order: RoutedOrder, now: number): DarkOrder => ({
  orderId: order.orderId,
  clientOrderId: order.clientOrderId,
  userId: order.userId,
  asset: order.asset,
  side: order.side,
  quantity: order.quantity,
  remainingQty: order.quantity,
  limitPrice: order.limitPrice,
  admittedAt: now,
  deadlineAt: now + ORDER_TIMEOUT_MS,
  strategy: order.strategy,
  algoParams: order.algoParams,
  desk: order.desk ?? "equity",
});

function admitRouted(order: RoutedOrder): void {
  if (!forDarkPool(order)) return; // not for us
  const reason = rejection(order);
  if (reason) {
    logger.warn(`Rejected order ${order.orderId}: ${reason}`);
    return;
  }
  addToPool(darkOrderFromRouted(order, Date.now()));
  logger.info(
    `Admitted ${order.side} ${order.quantity} ${order.asset} @ limit=${order.limitPrice} orderId=${order.orderId}`
  );
}

const cancellations = createCancellationTracker();

async function sendChildDone(
  child: OrderChild,
  filledQty: number,
  reason: ChildDoneReason
): Promise<void> {
  logger.info(`Dark child ${child.childId} done: ${reason}, filled=${filledQty}`);
  await producer
    ?.send("orders.child.done", childDoneEvent(child, filledQty, reason, Date.now()))
    .catch(() => {});
}

const childDone = (order: DarkOrder, reason: ChildDoneReason): Promise<void> =>
  order.child
    ? sendChildDone(order.child, order.quantity - order.remainingQty, reason)
    : Promise.resolve();

const parentCancelled = (child: OrderChild): boolean => {
  const match = cancellations.lookup([child.parentOrderId, child.clientOrderId]);
  return match !== null && cancellationApplies(match, child);
};

/** An algo child probing the pool: rests until its expiry, then reports done (#1464). */
async function admitChild(child: OrderChild): Promise<void> {
  if (parentCancelled(child)) return sendChildDone(child, 0, "parent-cancelled");
  const order = admitDarkChild(child, Date.now(), DARK_CHILD_MAX_REST_MS);
  if (!order) return sendChildDone(child, 0, "expired");
  addToPool(order);
  logger.info(
    `Admitted dark child ${child.childId}: ${child.side} ${child.quantity} ${child.asset} ` +
      `@ limit=${child.limitPrice} minQty=${child.minQty ?? 0}`
  );
}

/** Takes out the resting children of a cancelled parent and reports each one done. */
async function cancelChildren(cancelled: OrderCancelled): Promise<void> {
  cancellations.record([cancelled.orderId, cancelled.clientOrderId], {
    ownerId: cancelled.userId,
    issuedBy: cancelled.issuedBy,
    issuedByRole: cancelled.issuedByRole,
  });
  const hit = (order: DarkOrder) => order.child !== undefined && parentCancelled(order.child);
  const removed = [...orderBook.values()].flatMap((pool) => {
    const taken = [...pool.buys, ...pool.sells].filter(hit);
    pool.buys = pool.buys.filter((o) => !hit(o));
    pool.sells = pool.sells.filter((o) => !hit(o));
    return taken;
  });
  await Promise.all(removed.map((order) => childDone(order, "parent-cancelled")));
}

const handleChild = (raw: unknown): Promise<void> | undefined => {
  const parsed = OrderChildSchema.safeParse(raw);
  return parsed.success && isDarkChild(parsed.data) ? admitChild(parsed.data) : undefined;
};

const handleCancelled = (raw: unknown): Promise<void> | undefined => {
  const parsed = OrderCancelledSchema.safeParse(raw);
  return parsed.success ? cancelChildren(parsed.data) : undefined;
};

const HANDLERS: Record<string, (raw: unknown) => Promise<void> | void> = {
  "orders.routed": (raw) => admitRouted(raw as RoutedOrder),
  "orders.child": handleChild,
  "orders.cancelled": handleCancelled,
};

const consumer = await createConsumer("dark-pool-routed", [
  "orders.routed",
  "orders.child",
  "orders.cancelled",
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

consumer?.onMessage((topic, raw) => {
  Promise.resolve(HANDLERS[topic]?.(raw)).catch((err) =>
    logger.error(`Could not handle ${topic}`, { err })
  );
});

interface Match {
  fill: DarkFill;
  buy?: DarkOrder;
  sell?: DarkOrder;
}

function poolMatches(asset: string, pool: SymbolPool, midPrice: number, now: number): Match[] {
  if (pool.buys.length === 0 || pool.sells.length === 0) return [];
  const buyMap = new Map(pool.buys.map((o) => [o.orderId, o]));
  const sellMap = new Map(pool.sells.map((o) => [o.orderId, o]));
  return matchSymbol(pool, asset, midPrice, now, nextExecId, () => settlementDate("equity")).map(
    (fill) => ({ fill, buy: buyMap.get(fill.buyOrderId), sell: sellMap.get(fill.sellOrderId) })
  );
}

/** Crosses resting children with simulated natural counterparties (DARK_POOL_SIM_CONTRA). */
function contraMatches(pool: SymbolPool, midPrice: number, volume: number, now: number): Match[] {
  return [...pool.buys, ...pool.sells].flatMap((order) => {
    const qty = contraQty(order, midPrice, volume, now, CONTRA, Math.random);
    if (qty <= 0) return [];
    order.remainingQty -= qty;
    const fill = contraFill(order, qty, midPrice, nextExecId(), settlementDate("equity"), now);
    return [order.side === "BUY" ? { fill, buy: order } : { fill, sell: order }];
  });
}

async function publishMatch({ fill, buy, sell }: Match): Promise<void> {
  logger.info(
    `Match ${fill.execId}: ${fill.matchedQty} ${fill.asset} @ ${fill.midPrice} ` +
      `buy=${fill.buyOrderId} sell=${fill.sellOrderId}`
  );
  totalMatchedToday++;
  totalMatchedAllTime++;
  const sides = [
    ["BUY", buy],
    ["SELL", sell],
  ].flatMap(([side, order]) => (order ? [[side, order] as ["BUY" | "SELL", DarkOrder]] : []));

  await producer?.send("dark.execution", fill).catch(() => {});
  for (const [side, order] of sides) {
    await producer?.send("orders.filled", buildOrdersFilled(fill, side, order)).catch(() => {});
  }
  for (const [side, order] of sides) {
    await producer?.send("fix.execution", buildFixExecution(fill, side, order)).catch(() => {});
  }
}

/** Children this cycle's matches filled completely, once each. */
const filledChildren = (matches: Match[]): DarkOrder[] => [
  ...new Set(
    matches
      .flatMap(({ buy, sell }) => [buy, sell])
      .filter((o): o is DarkOrder => o?.child !== undefined && o.remainingQty === 0)
  ),
];

const volumeOf = (tick: ReturnType<typeof marketClient.getLatest>, asset: string): number =>
  (tick.volumes ?? {})[asset] ?? 0;

function dropIfEmpty(asset: string, pool: SymbolPool): void {
  if (pool.buys.length === 0 && pool.sells.length === 0) orderBook.delete(asset);
}

async function publishMatches(matches: Match[]): Promise<void> {
  for (const match of matches) await publishMatch(match);
  for (const order of filledChildren(matches)) await childDone(order, "filled");
}

async function matchAsset(
  asset: string,
  pool: SymbolPool,
  tick: ReturnType<typeof marketClient.getLatest>,
  now: number
): Promise<void> {
  const midPrice = tick.prices[asset];
  if (!midPrice) {
    logger.warn(`No price for ${asset}, skipping match`);
    return;
  }
  const matches = [
    ...poolMatches(asset, pool, midPrice, now),
    ...contraMatches(pool, midPrice, volumeOf(tick, asset), now),
  ];
  pool.buys = pool.buys.filter((o) => o.remainingQty > 0);
  pool.sells = pool.sells.filter((o) => o.remainingQty > 0);
  await publishMatches(matches);
  dropIfEmpty(asset, pool);
}

const hasChild = (pool: SymbolPool): boolean =>
  [...pool.buys, ...pool.sells].some((o) => o.child !== undefined);

/** Worth a match cycle: both sides have orders, or a child could meet simulated contra. */
const needsMatch = (pool: SymbolPool): boolean =>
  (pool.buys.length > 0 && pool.sells.length > 0) || hasChild(pool);

async function runMatchCycle(): Promise<void> {
  const tick = marketClient.getLatest();
  const now = Date.now();
  for (const [asset, pool] of orderBook) {
    if (needsMatch(pool)) await matchAsset(asset, pool, tick, now);
  }
}

async function handleResidual(order: DarkOrder, asset: string, now: number): Promise<void> {
  logger.info(
    `Order ${order.orderId} (${order.side} ${order.remainingQty} ${asset}) timed out, action=${RESIDUAL_ACTION}`
  );

  if (RESIDUAL_ACTION === "reroute") {
    const reroutedOrder = {
      orderId: order.orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      asset,
      side: order.side,
      quantity: order.remainingQty,
      limitPrice: order.limitPrice,
      strategy: order.strategy,
      algoParams: order.algoParams,
      desk: order.desk,
      marketType: "lit",
      destinationVenue: "XNAS",
      reroutedFromDark: true,
      ts: now,
    };
    await producer?.send("orders.routed", reroutedOrder).catch(() => {});
    return;
  }
  await producer
    ?.send("orders.expired", {
      orderId: order.orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      asset,
      side: order.side,
      remainingQty: order.remainingQty,
      reason: "dark_pool_timeout",
      ts: now,
    })
    .catch(() => {});
}

/** A timed-out child reports done and goes back to its algo; a parent's residual is handled. */
const handleExpired = (order: DarkOrder, asset: string, now: number): Promise<void> =>
  order.child ? childDone(order, "expired") : handleResidual(order, asset, now);

function rollDailyCount(): void {
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (todayUtc === todayDateUtc) return;
  totalMatchedToday = 0;
  todayDateUtc = todayUtc;
}

async function sweepPool(asset: string, pool: SymbolPool, now: number): Promise<void> {
  const expired = [...pool.buys, ...pool.sells].filter(
    (o) => now >= o.deadlineAt && o.remainingQty > 0
  );
  pool.buys = pool.buys.filter((o) => now < o.deadlineAt);
  pool.sells = pool.sells.filter((o) => now < o.deadlineAt);
  for (const order of expired) await handleExpired(order, asset, now);
  dropIfEmpty(asset, pool);
}

async function sweepExpiredOrders(): Promise<void> {
  const now = Date.now();
  rollDailyCount();
  for (const [asset, pool] of orderBook) await sweepPool(asset, pool, now);
}

setInterval(() => {
  runMatchCycle().catch((err) => logger.error("async error", { err }));
}, MATCH_CYCLE_MS);
setInterval(() => {
  sweepExpiredOrders().catch((err) => logger.error("async error", { err }));
}, EXPIRY_SWEEP_MS);

logger.info(`Listening for orders.routed (DARK1), dark children and cancellations on message bus`);
logger.info(
  `Match cycle=${MATCH_CYCLE_MS}ms timeout=${ORDER_TIMEOUT_MS}ms residual=${RESIDUAL_ACTION} ` +
    `simulated contra=${CONTRA.enabled}`
);

serveFetch({ port: PORT }, (req) => {
  const url = new URL(req.url);

  if (req.method === "OPTIONS") return corsOptions();

  if (url.pathname === "/health" && req.method === "GET") {
    return json({ service: "dark-pool", version: VERSION, status: "ok" });
  }

  if (url.pathname === "/pool/stats" && req.method === "GET") {
    const depth: Record<string, { buys: number; sells: number; buyQty: number; sellQty: number }> =
      {};
    for (const [asset, pool] of orderBook) {
      depth[asset] = {
        buys: pool.buys.length,
        sells: pool.sells.length,
        buyQty: pool.buys.reduce((s, o) => s + o.remainingQty, 0),
        sellQty: pool.sells.reduce((s, o) => s + o.remainingQty, 0),
      };
    }
    return json({
      service: "dark-pool",
      version: VERSION,
      matchCycleMs: MATCH_CYCLE_MS,
      orderTimeoutMs: ORDER_TIMEOUT_MS,
      residualAction: RESIDUAL_ACTION,
      totalMatchedToday,
      totalMatchedAllTime,
      currentDepth: depth,
      ts: Date.now(),
    });
  }

  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
});
