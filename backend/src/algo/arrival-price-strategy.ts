import "#veta/bootstrap";
/**
 * ARRIVAL PRICE (Implementation Shortfall) order algorithm
 *
 * Captures the mid-price at the moment the order arrives (the "arrival price").
 * Executes over the order duration, sending slices on a schedule that is:
 *   - Front-loaded when urgency is high or price is favourable vs arrival
 *   - Paused when adverse drift from the arrival price exceeds maxSlippageBps
 *
 * algoParams.urgency        (1–100, default 50): higher = more aggressive/front-loaded
 * algoParams.maxSlippageBps (default 30):        pause if adverse drift > threshold
 *
 * Subscribes to: orders.routed, orders.filled
 * Publishes to:  orders.child, orders.expired, algo.heartbeat
 */
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import {
  FillEventSchema,
  type FillEvent,
  RoutedOrderSchema,
  type RoutedOrder,
} from "#veta/schemas/orders";
import {
  armAlgoIdleExit,
  serveAlgoHealth,
  startExpirySweep,
  subscribeNewsSignals,
} from "./common-http.ts";
import { capToDepth } from "./depth-cap.ts";

const PORT = Number(process.env.ARRIVAL_PRICE_ALGO_PORT) || 5023;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const VERSION = process.env.COMMIT_SHA || "dev";
const ALGO = "ARRIVAL_PRICE" as const;

/** Target interval between slices at urgency=50 (one slice every 5s). */
const BASE_SLICE_INTERVAL_SECS = 5;

logger.info(`Starting on port ${PORT}`);

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("arrival-price-algo").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

interface ActiveAP {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  limitPrice: number;
  expiresAt: number; // absolute ms
  receivedAt: number; // ms, when order was queued
  arrivalPrice: number; // mid-price captured at receipt
  urgency: number; // 1–100
  maxSlippageBps: number; // adverse drift threshold
  totalQty: number;
  totalRemaining: number;
  filledQty: number;
  costBasis: number;
  sliceCount: number;
  lastSliceAt: number; // ms, timestamp of last child order sent
}

/** Active AP orders, keyed by orderId. */
const activeOrders = new Map<string, ActiveAP>();

const IDLE_TIMEOUT_MS =
  Number(process.env.ARRIVAL_PRICE_ALGO_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const idleExit = armAlgoIdleExit(
  IDLE_TIMEOUT_MS,
  () => activeOrders.size === 0,
  "arrival-price-algo"
);

await createTypedConsumer("ap-algo-routed", [
  {
    topic: "orders.routed",
    schema: RoutedOrderSchema,
    handler: (order: RoutedOrder) => {
      idleExit.touch();
      if ((order.strategy ?? "").toUpperCase() !== ALGO) return;
      if (order.limitPrice === undefined) {
        logger.warn(`Rejecting ${order.orderId}: missing limitPrice`);
        return;
      }

      const params = order.algoParams ?? {};
      const urgency = Math.min(100, Math.max(1, Number(params.urgency ?? 50)));
      const maxSlippageBps = Math.max(1, Number(params.maxSlippageBps ?? 30));

      const arrivalPrice = marketClient.getLatest()?.prices[order.asset] ?? order.limitPrice;

      const ap: ActiveAP = {
        orderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        asset: order.asset,
        side: order.side,
        limitPrice: order.limitPrice,
        expiresAt: Date.now() + Number(order.expiresAt ?? 300) * 1_000,
        receivedAt: Date.now(),
        arrivalPrice,
        urgency,
        maxSlippageBps,
        totalQty: order.quantity,
        totalRemaining: order.quantity,
        filledQty: 0,
        costBasis: 0,
        sliceCount: 0,
        lastSliceAt: 0,
      };

      activeOrders.set(order.orderId, ap);

      logger.info(
        `Queued ${order.orderId}: ${order.quantity} ${order.asset} arrival=${arrivalPrice.toFixed(
          4
        )} urgency=${urgency} maxSlippage=${maxSlippageBps}bps`
      );

      producer
        ?.send("algo.heartbeat", {
          algo: ALGO,
          orderId: order.orderId,
          event: "start",
          asset: order.asset,
          quantity: order.quantity,
          arrivalPrice,
          urgency,
          maxSlippageBps,
          ts: Date.now(),
        })
        .catch(() => {});
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

await createTypedConsumer("ap-algo-fills", [
  {
    topic: "orders.filled",
    schema: FillEventSchema,
    handler: (fill: FillEvent) => {
      if ((fill.algo ?? "").toUpperCase() !== ALGO) return;

      const order = fill.parentOrderId ? activeOrders.get(fill.parentOrderId) : undefined;
      if (!order) return;

      const qty = fill.filledQty ?? 0;
      const price = fill.avgFillPrice ?? 0;
      order.filledQty += qty;
      order.costBasis += qty * price;
      order.totalRemaining = Math.max(0, order.totalRemaining - qty);

      logger.info(
        `Fill ${order.orderId}: +${qty} @ ${price.toFixed(2)} | remaining=${order.totalRemaining}`
      );

      if (order.totalRemaining <= 0) {
        const avgFill = order.filledQty > 0 ? order.costBasis / order.filledQty : 0;
        const slipBps = ((avgFill - order.arrivalPrice) / order.arrivalPrice) * 10_000;
        logger.info(
          `Complete ${order.orderId}: filled=${order.filledQty} avg=${avgFill.toFixed(
            4
          )} slippage=${slipBps.toFixed(1)}bps`
        );
        activeOrders.delete(order.orderId);
        producer
          ?.send("algo.heartbeat", {
            algo: ALGO,
            orderId: order.orderId,
            event: "complete",
            asset: order.asset,
            filled: order.filledQty,
            avgFillPrice: avgFill.toFixed(4),
            arrivalPrice: order.arrivalPrice,
            slippageBps: slipBps.toFixed(1),
            ts: Date.now(),
          })
          .catch(() => {});
      }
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
          algo: ALGO,
          filledQty: order.filledQty,
          avgFillPrice: order.filledQty > 0 ? avgFill : 0,
          ts: now,
        })
        .catch(() => {});
      continue;
    }

    const rawDriftBps = ((marketPrice - order.arrivalPrice) / order.arrivalPrice) * 10_000;
    const adverseDriftBps = order.side === "BUY" ? rawDriftBps : -rawDriftBps;

    if (adverseDriftBps > order.maxSlippageBps) {
      await producer
        ?.send("algo.heartbeat", {
          algo: ALGO,
          orderId: order.orderId,
          asset: order.asset,
          event: "paused",
          marketPrice,
          arrivalPrice: order.arrivalPrice,
          adverseDriftBps: adverseDriftBps.toFixed(1),
          totalRemaining: order.totalRemaining,
          ts: now,
        })
        .catch(() => {});
      continue;
    }

    // docs: /development/playbooks/add-algo-strategy/
    // #region docs:arrival-price-urgency-scaling
    const durationMs = order.expiresAt - order.receivedAt;
    const durationSecs = durationMs / 1_000;
    const targetSlices = Math.max(1, Math.ceil(durationSecs / BASE_SLICE_INTERVAL_SECS));
    const urgencyFactor = order.urgency / 50;
    let sliceIntervalMs = durationMs / (urgencyFactor * targetSlices);

    if (adverseDriftBps < 0) {
      sliceIntervalMs *= 0.8;
    }
    // #endregion docs:arrival-price-urgency-scaling

    if (now - order.lastSliceAt < sliceIntervalMs) continue;

    const sliceQty = capToDepth(
      Math.min(Math.ceil(order.totalQty / targetSlices), order.totalRemaining),
      tick,
      order.asset
    );
    if (sliceQty <= 0) continue;

    order.sliceCount += 1;
    const childId = `${order.orderId}-ap-${order.sliceCount}`;
    order.lastSliceAt = now;

    logger.info(
      `Slice ${order.sliceCount} for ${order.orderId}: ${sliceQty} ${order.asset} @ mkt ${marketPrice.toFixed(
        4
      )} (arrival ${order.arrivalPrice.toFixed(4)}, drift ${adverseDriftBps.toFixed(1)}bps)`
    );

    await producer
      ?.send("orders.child", {
        childId,
        parentOrderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        algo: ALGO,
        asset: order.asset,
        side: order.side,
        quantity: sliceQty,
        limitPrice: order.limitPrice,
        marketPrice,
        arrivalPrice: order.arrivalPrice,
        driftBps: rawDriftBps.toFixed(1),
        sliceIndex: order.sliceCount,
        ts: now,
      })
      .catch(() => {});

    await producer
      ?.send("algo.heartbeat", {
        algo: ALGO,
        orderId: order.orderId,
        asset: order.asset,
        event: "slice",
        sliceIndex: order.sliceCount,
        sliceQty,
        totalRemaining: order.totalRemaining,
        filledQty: order.filledQty,
        marketPrice,
        arrivalPrice: order.arrivalPrice,
        driftBps: rawDriftBps.toFixed(1),
        ts: now,
      })
      .catch(() => {});
  }
});

startExpirySweep(activeOrders, producer, "ARRIVAL_PRICE", "arrival-price-algo");

serveAlgoHealth(PORT, "arrival-price", VERSION, () => activeOrders.size);

subscribeNewsSignals("ap-algo-news", "arrival-price-algo");
