import "#veta/bootstrap";
/**
 * MOMENTUM order algorithm
 *
 * Signal-driven EMA crossover strategy. Waits for a favourable price trend
 * before routing child orders, using a fast/slow EMA crossover to identify
 * momentum direction.
 *
 * On each market tick:
 *   - Updates shortEMA and longEMA with the latest price
 *   - Computes signal = (shortEMA - longEMA) / longEMA * 10000  (in bps)
 *   - BUY:  routes a tranche when signal > entryThresholdBps (upward momentum)
 *   - SELL: routes a tranche when signal < -entryThresholdBps (downward momentum)
 *
 * algoParams.entryThresholdBps  (default 10): signal strength to trigger routing
 * algoParams.maxTranches        (default 5):  max number of child orders
 * algoParams.shortEmaPeriod     (default 3):  fast EMA tick period
 * algoParams.longEmaPeriod      (default 8):  slow EMA tick period
 * algoParams.cooldownTicks      (default 3):  ticks to wait after routing
 *
 * Subscribes to: orders.routed, orders.filled
 * Publishes to:  orders.child, orders.expired, algo.heartbeat
 */
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import {
  type FillEvent,
  FillEventSchema,
  type RoutedOrder,
  RoutedOrderSchema,
} from "#veta/schemas/orders";
import {
  armAlgoIdleExit,
  serveAlgoHealth,
  startExpirySweep,
  subscribeNewsSignals,
} from "./common-http.ts";
import { capToDepth } from "./depth-cap.ts";

const PORT = Number(process.env.MOMENTUM_ALGO_PORT) || 5025;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const VERSION = process.env.COMMIT_SHA || "dev";

const ALGO = "MOMENTUM" as const;

logger.info(`Starting on port ${PORT}`);

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("momentum-algo").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

function nextEma(price: number, prevEma: number, period: number): number {
  const k = 2 / (period + 1);
  return price * k + prevEma * (1 - k);
}

interface ActiveMomentum {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  limitPrice: number;
  expiresAt: number; // absolute ms
  entryPrice: number; // price at order receipt
  entryThresholdBps: number;
  maxTranches: number;
  shortEmaPeriod: number;
  longEmaPeriod: number;
  cooldownTicks: number;
  shortEma: number; // current fast EMA value
  longEma: number; // current slow EMA value
  ticksSeen: number; // total ticks processed for this order
  cooldownRemaining: number; // ticks remaining in cooldown after last route
  tranchesRouted: number;
  trancheSize: number; // shares per tranche (totalQty / maxTranches)
  totalQty: number;
  remainingQty: number;
  filledQty: number;
  costBasis: number;
}

/** Active momentum orders, keyed by orderId. */
const activeOrders = new Map<string, ActiveMomentum>();

const IDLE_TIMEOUT_MS = Number(process.env.MOMENTUM_ALGO_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const idleExit = armAlgoIdleExit(IDLE_TIMEOUT_MS, () => activeOrders.size === 0, "momentum-algo");

await createTypedConsumer("momentum-algo-routed", [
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
      const entryThresholdBps = Math.max(0.1, Number(params.entryThresholdBps ?? 10));
      const maxTranches = Math.max(1, Number(params.maxTranches ?? 5));
      const shortEmaPeriod = Math.max(2, Number(params.shortEmaPeriod ?? 3));
      const longEmaPeriod = Math.max(shortEmaPeriod + 1, Number(params.longEmaPeriod ?? 8));
      const cooldownTicks = Math.max(1, Number(params.cooldownTicks ?? 3));

      const entryPrice = marketClient.getLatest()?.prices[order.asset] ?? order.limitPrice;

      const mom: ActiveMomentum = {
        orderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        asset: order.asset,
        side: order.side,
        limitPrice: order.limitPrice,
        expiresAt: Date.now() + Number(order.expiresAt ?? 300) * 1_000,
        entryPrice,
        entryThresholdBps,
        maxTranches,
        shortEmaPeriod,
        longEmaPeriod,
        cooldownTicks,
        shortEma: entryPrice,
        longEma: entryPrice,
        ticksSeen: 0,
        cooldownRemaining: 0,
        tranchesRouted: 0,
        trancheSize: Math.max(1, Math.ceil(order.quantity / maxTranches)),
        totalQty: order.quantity,
        remainingQty: order.quantity,
        filledQty: 0,
        costBasis: 0,
      };

      activeOrders.set(order.orderId, mom);

      logger.info(
        `Queued ${order.orderId}: ${order.quantity} ${order.asset} entry=${entryPrice.toFixed(
          4
        )} threshold=${entryThresholdBps}bps maxTranches=${maxTranches}`
      );

      producer
        ?.send("algo.heartbeat", {
          algo: ALGO,
          orderId: order.orderId,
          event: "start",
          asset: order.asset,
          quantity: order.quantity,
          entryPrice,
          entryThresholdBps,
          maxTranches,
          shortEmaPeriod,
          longEmaPeriod,
          cooldownTicks,
          ts: Date.now(),
        })
        .catch(() => {});
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

await createTypedConsumer("momentum-algo-fills", [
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
      order.remainingQty = Math.max(0, order.remainingQty - qty);

      logger.info(
        `Fill ${order.orderId}: +${qty} @ ${price.toFixed(2)} | remaining=${order.remainingQty}`
      );

      if (order.remainingQty <= 0) {
        const avgFill = order.filledQty > 0 ? order.costBasis / order.filledQty : 0;
        logger.info(
          `Complete ${order.orderId}: filled=${order.filledQty} avg=${avgFill.toFixed(4)}`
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

    order.ticksSeen += 1;
    order.shortEma = nextEma(marketPrice, order.shortEma, order.shortEmaPeriod);
    order.longEma = nextEma(marketPrice, order.longEma, order.longEmaPeriod);

    const signal = ((order.shortEma - order.longEma) / order.longEma) * 10_000;

    if (order.cooldownRemaining > 0) {
      order.cooldownRemaining -= 1;
    }

    const warmedUp = order.ticksSeen >= order.longEmaPeriod;

    const signalFavourable =
      (order.side === "BUY" && signal > order.entryThresholdBps) ||
      (order.side === "SELL" && signal < -order.entryThresholdBps);

    await producer
      ?.send("algo.heartbeat", {
        algo: ALGO,
        orderId: order.orderId,
        asset: order.asset,
        event: "signal",
        marketPrice,
        shortEma: order.shortEma.toFixed(4),
        longEma: order.longEma.toFixed(4),
        signalBps: signal.toFixed(2),
        warmedUp,
        signalFavourable,
        cooldownRemaining: order.cooldownRemaining,
        tranchesRouted: order.tranchesRouted,
        remainingQty: order.remainingQty,
        ts: now,
      })
      .catch(() => {});

    if (
      !warmedUp ||
      !signalFavourable ||
      order.cooldownRemaining > 0 ||
      order.remainingQty <= 0 ||
      order.tranchesRouted >= order.maxTranches
    ) {
      continue;
    }

    const qty = capToDepth(Math.min(order.trancheSize, order.remainingQty), tick, order.asset);
    if (qty <= 0) continue;

    order.tranchesRouted += 1;
    order.cooldownRemaining = order.cooldownTicks;
    const childId = `${order.orderId}-mom-${Date.now()}`;

    logger.info(
      `Tranche ${order.tranchesRouted} for ${order.orderId}: ${qty} ${order.asset} @ mkt ${marketPrice.toFixed(
        4
      )} signal=${signal.toFixed(2)}bps`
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
        quantity: qty,
        limitPrice: order.limitPrice,
        marketPrice,
        entryPrice: order.entryPrice,
        signalBps: signal.toFixed(2),
        trancheIndex: order.tranchesRouted,
        ts: now,
      })
      .catch(() => {});

    await producer
      ?.send("algo.heartbeat", {
        algo: ALGO,
        orderId: order.orderId,
        asset: order.asset,
        event: "route",
        trancheIndex: order.tranchesRouted,
        qty,
        marketPrice,
        signalBps: signal.toFixed(2),
        remainingQty: order.remainingQty,
        filledQty: order.filledQty,
        ts: now,
      })
      .catch(() => {});
  }
});

startExpirySweep(activeOrders, producer, "MOMENTUM", "momentum-algo");

serveAlgoHealth(PORT, "momentum", VERSION, () => activeOrders.size);

subscribeNewsSignals("momentum-algo-news", "momentum-algo");
