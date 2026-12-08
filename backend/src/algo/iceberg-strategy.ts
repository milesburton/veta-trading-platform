import "#veta/bootstrap";
/**
 * ICEBERG order algorithm
 *
 * Consumes "orders.routed" from the bus (strategy=ICEBERG).
 * Hides total order size by sending one small "visible" slice at a time.
 * Waits for each child to fill (via orders.filled) before revealing the next.
 *
 * algoParams.visibleQty controls slice size (default: 100 shares).
 *
 * Subscribes to: orders.routed, orders.filled
 * Publishes to:  orders.child, orders.expired, algo.heartbeat
 */
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import type { FillEvent, RoutedOrder } from "#veta/schemas/orders";
import { FillEventSchema, RoutedOrderSchema } from "#veta/schemas/orders";
import {
  armAlgoIdleExit,
  serveAlgoHealth,
  startExpirySweep,
  subscribeNewsSignals,
} from "./common-http.ts";
import { capToDepth } from "./depth-cap.ts";

const PORT = Number(process.env.ICEBERG_ALGO_PORT) || 5021;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const VERSION = process.env.COMMIT_SHA || "dev";

logger.info(`Starting on port ${PORT}`);

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("iceberg-algo").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

interface ActiveIceberg {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  limitPrice: number;
  expiresAt: number; // absolute ms
  visibleQty: number; // slice size (shares per reveal)
  totalRemaining: number; // shares still to execute
  currentSliceQty: number; // qty of the next slice to send
  sliceInFlight: boolean; // true while EMS is processing a child
  filledQty: number; // aggregate filled shares
  costBasis: number; // aggregate cost (for avg fill price)
  sliceCount: number; // total slices sent (for unique childId)
}

const activeOrders = new Map<string, ActiveIceberg>();

const IDLE_TIMEOUT_MS = Number(process.env.ICEBERG_ALGO_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const idleExit = armAlgoIdleExit(IDLE_TIMEOUT_MS, () => activeOrders.size === 0, "iceberg-algo");

await createTypedConsumer("iceberg-algo-routed", [
  {
    topic: "orders.routed",
    schema: RoutedOrderSchema,
    handler: (order: RoutedOrder) => {
      idleExit.touch();
      if ((order.strategy ?? "").toUpperCase() !== "ICEBERG") return;
      if (order.limitPrice === undefined) {
        logger.warn(`Rejecting ${order.orderId}: missing limitPrice`);
        return;
      }

      const visibleQty = Math.max(1, Number(order.algoParams?.visibleQty ?? 100));
      const totalQty = order.quantity;

      const iceberg: ActiveIceberg = {
        orderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        asset: order.asset,
        side: order.side,
        limitPrice: order.limitPrice,
        expiresAt: Date.now() + Number(order.expiresAt ?? 300) * 1_000,
        visibleQty,
        totalRemaining: totalQty,
        currentSliceQty: Math.min(visibleQty, totalQty),
        sliceInFlight: false,
        filledQty: 0,
        costBasis: 0,
        sliceCount: 0,
      };

      activeOrders.set(order.orderId, iceberg);

      logger.info(
        `Queued ${order.orderId}: ${totalQty} ${order.asset} total, ${visibleQty} per slice (${Math.ceil(
          totalQty / visibleQty
        )} slices)`
      );

      producer
        ?.send("algo.heartbeat", {
          algo: "ICEBERG",
          orderId: order.orderId,
          event: "start",
          asset: order.asset,
          quantity: totalQty,
          visibleQty,
          slicesEstimated: Math.ceil(totalQty / visibleQty),
          ts: Date.now(),
        })
        .catch(() => {});
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

await createTypedConsumer("iceberg-algo-fills", [
  {
    topic: "orders.filled",
    schema: FillEventSchema,
    handler: (fill: FillEvent) => {
      if ((fill.algo ?? "").toUpperCase() !== "ICEBERG") return;

      const order = fill.parentOrderId ? activeOrders.get(fill.parentOrderId) : undefined;
      if (!order) return;

      const qty = fill.filledQty ?? 0;
      const price = fill.avgFillPrice ?? 0;
      order.filledQty += qty;
      order.costBasis += qty * price;
      order.totalRemaining = Math.max(0, order.totalRemaining - qty);
      order.sliceInFlight = false;

      logger.info(
        `Fill ${order.orderId}: +${qty} @ ${price.toFixed(2)} | remaining=${order.totalRemaining}`
      );

      if (order.totalRemaining <= 0) {
        const avgFill = order.filledQty > 0 ? order.costBasis / order.filledQty : 0;
        logger.info(
          `Complete ${order.orderId}: filled=${order.filledQty} avg=${avgFill.toFixed(4)}`
        );
        activeOrders.delete(order.orderId);
        producer
          ?.send("algo.heartbeat", {
            algo: "ICEBERG",
            orderId: order.orderId,
            event: "complete",
            asset: order.asset,
            filled: order.filledQty,
            avgFillPrice: avgFill.toFixed(4),
            ts: Date.now(),
          })
          .catch(() => {});
        return;
      }

      order.currentSliceQty = Math.min(order.visibleQty, order.totalRemaining);
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.filled", { err });
  return null;
});

marketClient.onTick(async (tick) => {
  const now = Date.now();

  for (const order of [...activeOrders.values()]) {
    const marketPrice = tick.prices[order.asset];
    if (!marketPrice) continue;

    if (now >= order.expiresAt) {
      const avgFill = order.filledQty > 0 ? order.costBasis / order.filledQty : 0;
      logger.info(`Expired ${order.orderId}: filled=${order.filledQty} avg=${avgFill.toFixed(4)}`);
      activeOrders.delete(order.orderId);
      await producer
        ?.send("orders.expired", {
          orderId: order.orderId,
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          algo: "ICEBERG",
          filledQty: order.filledQty,
          avgFillPrice: order.filledQty > 0 ? avgFill : 0,
          ts: now,
        })
        .catch(() => {});
      continue;
    }

    const triggered =
      (order.side === "BUY" && marketPrice <= order.limitPrice) ||
      (order.side === "SELL" && marketPrice >= order.limitPrice);

    if (!triggered || order.sliceInFlight || order.currentSliceQty <= 0) {
      continue;
    }

    const sliceQty = capToDepth(order.currentSliceQty, tick, order.asset);
    order.sliceCount += 1;
    const childId = `${order.orderId}-ice-${order.sliceCount}`;
    order.sliceInFlight = true;

    logger.info(
      `Slice ${order.sliceCount} for ${order.orderId}: ${sliceQty} ${order.asset} @ mkt ${marketPrice}`
    );

    await producer
      ?.send("orders.child", {
        childId,
        parentOrderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        algo: "ICEBERG",
        asset: order.asset,
        side: order.side,
        quantity: sliceQty,
        limitPrice: order.limitPrice,
        marketPrice,
        sliceIndex: order.sliceCount,
        visibleQty: order.visibleQty,
        totalRemaining: order.totalRemaining,
        ts: now,
      })
      .catch(() => {});

    await producer
      ?.send("algo.heartbeat", {
        algo: "ICEBERG",
        orderId: order.orderId,
        asset: order.asset,
        sliceIndex: order.sliceCount,
        sliceQty,
        totalRemaining: order.totalRemaining,
        filledQty: order.filledQty,
        ts: now,
      })
      .catch(() => {});
  }
});

startExpirySweep(activeOrders, producer, "ICEBERG", "iceberg-algo");

serveAlgoHealth(PORT, "iceberg", VERSION, () => activeOrders.size);

subscribeNewsSignals("iceberg-algo-news", "iceberg-algo");
