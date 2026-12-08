import "#veta/bootstrap";
/**
 * SNIPER order algorithm
 * Multi-venue smart routing strategy. Picks the best-price venues from the EMS venue set on each price trigger and splits an aggression-controlled share of remaining quantity across them. See platform/smart-order-router for the full routing model.
 */
import { logger } from "#veta/logger";
import type { MarketTick } from "#veta/market-client";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import type { FillEvent, RoutedOrder } from "#veta/schemas/orders";
import { FillEventSchema, RoutedOrderSchema } from "#veta/schemas/orders";
import type { ChildOrderInput } from "./child-order.ts";
import {
  armAlgoIdleExit,
  serveAlgoHealth,
  startExpirySweep,
  subscribeNewsSignals,
} from "./common-http.ts";
import { availableSniperQty } from "./sniper-math.ts";

const PORT = Number(process.env.SNIPER_ALGO_PORT) || 5022;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const VERSION = process.env.COMMIT_SHA || "dev";

const ALGO = "SNIPER" as const;
const COOLDOWN_MS = 2_000;
const VENUES = ["XNAS", "ARCX", "BATS", "EDGX", "IEX", "MEMX", "XNYS"] as const;
type SorVenueMIC = (typeof VENUES)[number];

logger.info(`Starting on port ${PORT}`);

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT, { feed: "full" });
marketClient.start();

const producer = await createProducer("sniper-algo").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

function bestVenuePrice(
  tick: MarketTick,
  asset: string,
  venue: string,
  side: "BUY" | "SELL",
  fallback: number
): number {
  const book = tick.venueBooks?.[venue]?.[asset];
  const level = side === "BUY" ? book?.asks[0] : book?.bids[0];
  return level?.price ?? fallback;
}

interface ActiveSniper {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  limitPrice: number;
  expiresAt: number; // absolute ms
  aggressionPct: number; // 1–100: % of remaining qty to route per trigger
  maxVenues: number; // 1–3: number of venues to split across
  totalQty: number;
  totalRemaining: number;
  inFlightQty: number; // routed but not yet acknowledged by a fill
  filledQty: number;
  costBasis: number;
  sliceCount: number;
  cooldownUntil: number; // ms, no routing before this timestamp
}

/** Active sniper orders, keyed by orderId. */
const activeOrders = new Map<string, ActiveSniper>();

const IDLE_TIMEOUT_MS = Number(process.env.SNIPER_ALGO_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const idleExit = armAlgoIdleExit(IDLE_TIMEOUT_MS, () => activeOrders.size === 0, "sniper-algo");

await createTypedConsumer("sniper-algo-routed", [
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
      const aggressionPct = Math.min(100, Math.max(1, Number(params.aggressionPct ?? 80)));
      const maxVenues = Math.min(3, Math.max(1, Number(params.maxVenues ?? 2)));

      const sniper: ActiveSniper = {
        orderId: order.orderId,
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        asset: order.asset,
        side: order.side,
        limitPrice: order.limitPrice,
        expiresAt: Date.now() + Number(order.expiresAt ?? 300) * 1_000,
        aggressionPct,
        maxVenues,
        totalQty: order.quantity,
        totalRemaining: order.quantity,
        inFlightQty: 0,
        filledQty: 0,
        costBasis: 0,
        sliceCount: 0,
        cooldownUntil: 0,
      };

      activeOrders.set(order.orderId, sniper);

      logger.info(
        `Queued ${order.orderId}: ${order.quantity} ${order.asset} aggression=${aggressionPct}% maxVenues=${maxVenues}`
      );

      producer
        ?.send("algo.heartbeat", {
          algo: ALGO,
          orderId: order.orderId,
          event: "start",
          asset: order.asset,
          quantity: order.quantity,
          aggressionPct,
          maxVenues,
          ts: Date.now(),
        })
        .catch(() => {});
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

await createTypedConsumer("sniper-algo-fills", [
  {
    topic: "orders.filled",
    schema: FillEventSchema,
    handler: (fill: FillEvent) => {
      if ((fill.algo ?? "").toUpperCase() !== ALGO) return;

      const order = fill.parentOrderId ? activeOrders.get(fill.parentOrderId) : undefined;
      if (!order) return;

      const qty = fill.filledQty ?? 0;
      const price = fill.avgFillPrice ?? 0;
      order.inFlightQty = Math.max(0, order.inFlightQty - qty);
      order.filledQty += qty;
      order.costBasis += qty * price;
      order.totalRemaining = Math.max(0, order.totalRemaining - qty);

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

    const triggered =
      (order.side === "BUY" && marketPrice <= order.limitPrice) ||
      (order.side === "SELL" && marketPrice >= order.limitPrice);

    const availableQty = availableSniperQty(order.totalRemaining, order.inFlightQty);
    if (!triggered || now < order.cooldownUntil || availableQty <= 0) continue;

    const scored = VENUES.map((v) => ({
      venue: v as SorVenueMIC,
      price: bestVenuePrice(tick, order.asset, v, order.side, marketPrice),
    })).sort((a, b) => (order.side === "BUY" ? a.price - b.price : b.price - a.price));

    const selected = scored.slice(0, order.maxVenues);
    const routeQty = Math.max(1, Math.round((availableQty * order.aggressionPct) / 100));

    let dispatched = 0;
    for (const { venue, price: effectivePrice } of selected) {
      const book = tick.venueBooks?.[venue]?.[order.asset];
      const l1Size = (order.side === "BUY" ? book?.asks[0]?.size : book?.bids[0]?.size) ?? Infinity;
      const qty = Math.min(
        Math.max(1, Math.floor(routeQty / selected.length)),
        Math.floor(l1Size * 0.5),
        availableQty - dispatched
      );
      if (qty <= 0) break;

      order.sliceCount += 1;
      const childId = `${order.orderId}-snp-${order.sliceCount}`;

      logger.info(
        `Route ${order.sliceCount} for ${order.orderId}: ${qty} ${order.asset} → ${venue} @ ${effectivePrice.toFixed(4)}`
      );

      // Reserve before awaiting the Kafka acknowledgement. Fill events can
      // arrive as soon as the message is acknowledged; reserving afterward
      // would race the fill consumer and leave phantom in-flight quantity.
      order.inFlightQty += qty;
      if (!producer) {
        order.inFlightQty = Math.max(0, order.inFlightQty - qty);
        logger.warn(`Failed to route ${childId}: producer unavailable`);
        continue;
      }
      try {
        await producer.send("orders.child", {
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
          venue,
          effectivePrice,
          sliceIndex: order.sliceCount,
          ts: now,
        } satisfies ChildOrderInput);
      } catch (err) {
        order.inFlightQty = Math.max(0, order.inFlightQty - qty);
        logger.warn(`Failed to route ${childId}`, { err });
        continue;
      }

      dispatched += qty;
    }

    order.cooldownUntil = now + COOLDOWN_MS;

    await producer
      ?.send("algo.heartbeat", {
        algo: ALGO,
        orderId: order.orderId,
        asset: order.asset,
        event: "route",
        venuesUsed: selected.map((v) => v.venue),
        routed: dispatched,
        totalRemaining: order.totalRemaining,
        inFlightQty: order.inFlightQty,
        filledQty: order.filledQty,
        ts: now,
      })
      .catch(() => {});
  }
});

startExpirySweep(activeOrders, producer, "SNIPER", "sniper-algo");

serveAlgoHealth(PORT, "sniper", VERSION, () => activeOrders.size);

subscribeNewsSignals("sniper-algo-news", "sniper-algo");
