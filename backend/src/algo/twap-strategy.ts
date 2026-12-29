import "#veta/bootstrap";
/**
 * TWAP (Time-Weighted Average Price) algorithm
 *
 * Consumes "orders.routed" from the bus (strategy=TWAP).
 * Divides order into N time slices; on each interval publishes "orders.child"
 * to the bus. EMS subscribes and executes the fill.
 */
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import type { RoutedOrder } from "#veta/schemas/orders";
import { RoutedOrderSchema } from "#veta/schemas/orders";
import { sendChildOrder } from "./child-order.ts";
import { childRest } from "./child-rest.ts";
import { armAlgoIdleExit, serveAlgoHealth, subscribeNewsSignals } from "./common-http.ts";
import { capToDepth } from "./depth-cap.ts";
import {
  CHILD_SETTLE_MS,
  completeHeartbeat,
  createProgressReader,
  expiredEvent,
  type InFlightChild,
  journalBaseUrl,
  readSliceBudget,
} from "./fill-progress.ts";

const PORT = Number(process.env.TWAP_ALGO_PORT) || 5004;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const INTERVAL_MS = Number(process.env.TWAP_INTERVAL_MS) || 5_000;
const VERSION = process.env.COMMIT_SHA || "dev";

logger.info(`Starting, interval=${INTERVAL_MS}ms`);

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("twap-algo").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

let activeOrderCount = 0;
const IDLE_TIMEOUT_MS = Number(process.env.TWAP_ALGO_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const idleExit = armAlgoIdleExit(IDLE_TIMEOUT_MS, () => activeOrderCount === 0, "twap-algo");

const readProgress = createProgressReader(journalBaseUrl());

function twapSliceQty(remaining: number, slicesLeft: number): number {
  return Math.min(remaining, Math.ceil(remaining / Math.max(1, slicesLeft)));
}

async function executeTWAP(order: RoutedOrder): Promise<void> {
  const durationMs = (order.expiresAt ?? 300) * 1_000;
  const numSlices = Math.max(1, Math.round(durationMs / INTERVAL_MS));
  const tracked = {
    orderId: order.orderId,
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    asset: order.asset,
    side: order.side,
    quantity: order.quantity,
    expiresAt: Date.now() + durationMs,
  };

  logger.info(
    `Started ${order.orderId}: ${order.quantity} ${order.asset} over ${numSlices} slices`
  );

  await producer
    ?.send("algo.heartbeat", {
      algo: "TWAP",
      orderId: order.orderId,
      event: "start",
      asset: order.asset,
      quantity: order.quantity,
      numSlices,
      ts: Date.now(),
    })
    .catch(() => {});

  let inFlight: InFlightChild | null = null;

  for (let i = 0; i < numSlices; i++) {
    if (i > 0) await new Promise<void>((r) => setTimeout(r, INTERVAL_MS));

    const now = Date.now();
    const budget = await readSliceBudget(
      readProgress,
      order.orderId,
      order.quantity,
      inFlight,
      now
    );
    if (!budget) {
      logger.warn(`Slice ${i + 1}/${numSlices} skipped for ${order.orderId}: journal unavailable`);
      continue;
    }
    inFlight = budget.inFlight;
    if (budget.progress.filledQty >= order.quantity) break;
    if (inFlight || budget.remaining <= 0) continue;

    const tick = marketClient.getLatest();
    const marketPrice = tick.prices[order.asset];
    if (!marketPrice) {
      logger.warn(`Slice ${i + 1}/${numSlices} skipped for ${order.orderId}: no price yet`);
      continue;
    }
    const sliceQty = capToDepth(twapSliceQty(budget.remaining, numSlices - i), tick, order.asset);
    const childId = `${order.orderId}-twap-${i + 1}`;
    // A resting slice ends before the next one is due, so its done record is in by then.
    const rest = childRest("TWAP", {
      limitPrice: order.limitPrice,
      now,
      parentExpiresAt: tracked.expiresAt,
      windowMs: INTERVAL_MS * 0.8,
    });

    await sendChildOrder(producer, {
      childId,
      parentOrderId: order.orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      algo: "TWAP",
      asset: order.asset,
      side: order.side,
      quantity: sliceQty,
      limitPrice: order.limitPrice,
      marketPrice,
      sliceIndex: i,
      numSlices,
      ts: now,
      ...rest.child,
    });
    inFlight = { childId, quantity: sliceQty, sentAt: now, ...rest.inFlight };

    logger.info(`Slice ${i + 1}/${numSlices}: ${sliceQty} ${order.asset} @ mkt ${marketPrice}`);

    await producer
      ?.send("algo.heartbeat", {
        algo: "TWAP",
        orderId: order.orderId,
        asset: order.asset,
        pendingOrders: numSlices - i - 1,
        ts: Date.now(),
      })
      .catch(() => {});
  }

  if (inFlight) await new Promise<void>((r) => setTimeout(r, CHILD_SETTLE_MS));

  const now = Date.now();
  const progress = await readProgress(order.orderId);
  if (progress && progress.filledQty >= order.quantity) {
    await producer
      ?.send("algo.heartbeat", completeHeartbeat(tracked, "TWAP", progress, now))
      .catch(() => {});
  } else {
    await producer
      ?.send("orders.expired", expiredEvent(tracked, "TWAP", progress, now))
      .catch(() => {});
  }

  logger.info(
    `Complete ${order.orderId}: filled=${progress?.filledQty ?? "unknown"}/${order.quantity}`
  );
  activeOrderCount--;
}

await createTypedConsumer("twap-algo-routed", [
  {
    topic: "orders.routed",
    schema: RoutedOrderSchema,
    handler: (order: RoutedOrder) => {
      idleExit.touch();
      if ((order.strategy ?? "").toUpperCase() !== "TWAP") return;
      activeOrderCount++;
      executeTWAP(order).catch((err) => {
        logger.error(`TWAP execution failed for ${order.orderId}`, { err });
        activeOrderCount--;
      });
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

serveAlgoHealth(PORT, "twap", VERSION, () => 0);

subscribeNewsSignals("twap-algo-news", "twap-algo");
