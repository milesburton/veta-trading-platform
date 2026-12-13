import "#veta/bootstrap";
/**
 * Execution Management System (EMS)
 *
 * Subscribes to "orders.child" from the message bus (published by algo services).
 * Computes fills using current market data, then publishes:
 *   - "orders.filled", fill confirmation with all execution enrichment fields
 *   - "fix.execution", FIX-style execution report for the archive
 *   - "orders.child.done", once per child when EMS_CHILD_DONE_EVENTS=true
 *
 * No longer accepts direct HTTP order submission from algos.
 * HTTP surface (internal only): GET /health
 */
import { algoIdentifiers } from "#veta/algo-registry";
import { createExecIdGenerator } from "#veta/exec-id";
import { CORS_HEADERS, corsOptions, json, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import type { ChildDoneReason, OrderCancelled, OrderChild } from "#veta/schemas/orders";
import {
  ActiveOrderResponseSchema,
  OrderCancelledSchema,
  OrderChildSchema,
} from "#veta/schemas/orders";
import { type Desk, settlementDate } from "#veta/settlement";
import { nowMicros } from "../lib/clock.ts";
import { cancellationApplies, createCancellationTracker } from "./cancellation-tracker.ts";
import { childDoneEvent, childDoneEventsEnabled } from "./child-done.ts";
import {
  computeFees,
  computeFill,
  computeImpactBps,
  IMPACT_PER_1000_DEFAULT,
  PARTICIPATION_CAP_DEFAULT,
  pickWeightedVenue,
  reportedVenue,
  VALID_VENUES,
  type VenueMIC,
} from "./fill-math.ts";
import { ALL_VENUES, routeToBestVenue } from "./venue-router.ts";

const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5_000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const OMS_URL =
  process.env.OMS_URL ||
  `http://${process.env.OMS_HOST || "localhost"}:${process.env.OMS_PORT || "5002"}`;
const PORT = Number(process.env.EMS_PORT) || 5_001;
const VERSION = process.env.COMMIT_SHA || "dev";

const PARTICIPATION_CAP = Number(process.env.EMS_PARTICIPATION_CAP) || PARTICIPATION_CAP_DEFAULT;
const IMPACT_PER_1000 = Number(process.env.EMS_IMPACT_PER_1000_BPS) || IMPACT_PER_1000_DEFAULT;

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT, {
  feed: "full",
});
marketClient.start();

const COUNTERPARTIES = [
  "GSCO",
  "MSCO",
  "JPMS",
  "BAML",
  "CITI",
  "UBSS",
  "DBSI",
  "BARX",
  "MKTX",
  "VIRX",
  "CITD",
  "SUSG",
  "GETC",
  "JNST",
  "TWOC",
];

function pickCounterparty(): string {
  return COUNTERPARTIES[Math.floor(Math.random() * COUNTERPARTIES.length)];
}
function pickLiquidityFlag(venue: string): "MAKER" | "TAKER" | "CROSS" {
  const r = Math.random();
  const makerBias = venue === "BATS" || venue === "EDGX" ? 0.65 : 0.4;
  return r < makerBias ? "MAKER" : r < 0.95 ? "TAKER" : "CROSS";
}
function deskFromOrder(order: ChildOrder): Desk {
  if (order.instrumentType === "bond") return "fi";
  if (order.instrumentType === "option") return "derivatives";
  return "equity";
}

const producer = await createProducer("ems").catch((err) => {
  logger.warn("Redpanda unavailable, fills will not be published to bus", {
    err,
  });
  return null;
});

type ChildOrder = OrderChild;

const nextExecId = createExecIdGenerator("EX");

const cancellations = createCancellationTracker();

async function handleCancelled(cancelled: OrderCancelled): Promise<void> {
  cancellations.record([cancelled.orderId, cancelled.clientOrderId], {
    ownerId: cancelled.userId,
    issuedBy: cancelled.issuedBy,
    issuedByRole: cancelled.issuedByRole,
  });
  if (cancellations.overCapacity()) {
    logger.warn("Cancellation tracker over capacity, live cancellations are retained", {
      size: cancellations.size(),
    });
  }
}

async function activeParent(child: ChildOrder): Promise<{ desk?: Desk } | null> {
  try {
    const params = new URLSearchParams();
    params.set("orderId", child.parentOrderId);
    if (child.clientOrderId) params.set("clientOrderId", child.clientOrderId);
    if (child.userId) params.set("userId", child.userId);
    const res = await fetch(`${OMS_URL}/orders/active?${params.toString()}`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) {
      logger.warn(
        `OMS active-order gate check failed with status ${res.status} for ${child.childId}`
      );
      return null;
    }
    const body = ActiveOrderResponseSchema.parse(await res.json());
    return body.active ? { desk: body.desk } : null;
  } catch (err) {
    logger.warn(`OMS active-order gate check failed for ${child.childId}`, {
      err,
    });
    return null;
  }
}

interface ChildOutcome {
  filledQty: number;
  reason: ChildDoneReason;
}

const CHILD_DONE_EVENTS = childDoneEventsEnabled(process.env);

async function handleChildOrder(child: ChildOrder): Promise<void> {
  const outcome = await executeChild(child);
  if (!CHILD_DONE_EVENTS) return;
  await producer
    ?.send(
      "orders.child.done",
      childDoneEvent(child, outcome.filledQty, outcome.reason, Date.now())
    )
    .catch((err) => logger.warn(`Could not publish done for ${child.childId}`, { err }));
}

async function executeChild(child: ChildOrder): Promise<ChildOutcome> {
  const cancellation = cancellations.lookup([child.parentOrderId, child.clientOrderId]);
  if (cancellation && cancellationApplies(cancellation, child)) {
    logger.info(`Suppressed child ${child.childId}: parent ${child.parentOrderId} was cancelled`);
    return { filledQty: 0, reason: "parent-cancelled" };
  }
  if (cancellation) {
    logger.warn(
      `Ignored cancellation of ${child.parentOrderId} issued by ${cancellation.issuedBy ?? "unknown"}: not the owner`
    );
  }
  const parent = await activeParent(child);
  if (!parent) {
    logger.info(
      `Suppressed child ${child.childId}: parent ${child.parentOrderId} is not active in OMS`
    );
    return { filledQty: 0, reason: "parent-inactive" };
  }
  const desk = child.desk ?? parent.desk ?? deskFromOrder(child);
  const tick = marketClient.getLatest();
  const midPrice = tick.prices[child.asset];

  if (!midPrice) {
    logger.warn(`Unknown asset ${child.asset}, cannot fill ${child.childId}`);
    return { filledQty: 0, reason: "unknown-asset" };
  }

  const directedVenue =
    child.venue && VALID_VENUES.has(child.venue) ? (child.venue as VenueMIC) : null;

  const requestedPrice =
    child.limitPrice ??
    child.effectivePrice ??
    (child.side === "BUY" ? midPrice * 1.05 : midPrice * 0.95);

  const route = routeToBestVenue({
    childId: child.childId,
    asset: child.asset,
    side: child.side,
    quantity: child.quantity,
    limitPrice: requestedPrice,
    venueBooks: tick.venueBooks,
    candidates: directedVenue ? [directedVenue] : ALL_VENUES,
    now: Date.now(),
  });
  const executionVenue = route?.venue ?? directedVenue ?? pickWeightedVenue();
  const venue = reportedVenue(desk, executionVenue);

  let filledQty: number;
  let remainingQty: number;
  let avgFillPrice: number;
  let impactBps: number;

  if (route) {
    filledQty = route.match.filledQty;
    remainingQty = route.match.remainingQty;
    avgFillPrice = route.match.avgFillPrice ?? midPrice;
    impactBps = route.match.impactBps + route.match.unfilledImpactBps;
  } else {
    const tickVolume = tick.volumes[child.asset] ?? 1_000;
    const fallback = computeFill(child.quantity, tickVolume, executionVenue, PARTICIPATION_CAP);
    filledQty = fallback.filledQty;
    remainingQty = fallback.remainingQty;
    impactBps = computeImpactBps(filledQty, executionVenue, IMPACT_PER_1000);
    const impactFactor = child.side === "BUY" ? 1 + impactBps / 10_000 : 1 - impactBps / 10_000;
    avgFillPrice = child.effectivePrice ?? midPrice * impactFactor;
  }
  avgFillPrice = parseFloat(avgFillPrice.toFixed(4));

  if (filledQty <= 0) {
    logger.info(
      `No fill ${child.childId}: ${child.side} 0/${child.quantity} ${child.asset} ` +
        `limit ${requestedPrice} mid ${midPrice} via ${venue}`
    );
    return { filledQty: 0, reason: "ioc" };
  }

  const counterparty = pickCounterparty();
  const liquidityFlag = pickLiquidityFlag(executionVenue);
  const sd = settlementDate(desk);
  const { commissionUSD, secFeeUSD, finraTafUSD, totalFeeUSD } = computeFees(
    filledQty,
    avgFillPrice,
    child.side,
    liquidityFlag,
    desk
  );

  const execId = nextExecId();

  logger.info(
    `Fill ${execId}: ${child.side} ${filledQty}/${child.quantity} ${child.asset} ` +
      `@ ${avgFillPrice} via ${venue} (${liquidityFlag}) impact=${impactBps.toFixed(2)}bps`
  );

  const fillPayload = {
    execId,
    childId: child.childId,
    parentOrderId: child.parentOrderId,
    clientOrderId: child.clientOrderId,
    userId: child.userId,
    algo: child.algo,
    asset: child.asset,
    side: child.side,
    requestedQty: child.quantity,
    filledQty,
    remainingQty,
    avgFillPrice,
    midPrice,
    marketImpactBps: impactBps,
    venue,
    counterparty,
    liquidityFlag,
    commissionUSD,
    secFeeUSD,
    finraTafUSD,
    totalFeeUSD,
    settlementDate: sd,
    desk,
    marketType: child.marketType ?? "lit",
    ...algoIdentifiers(child.algo),
    ts: Date.now(),
    tsMicros: nowMicros(),
  };

  await producer?.send("orders.filled", fillPayload).catch(() => {});

  await producer
    ?.send("fix.execution", {
      execId,
      clOrdId: child.childId,
      origClOrdId: child.parentOrderId,
      symbol: child.asset,
      side: child.side === "BUY" ? "1" : "2",
      ordType: child.limitPrice != null ? "2" : "1", // 2=Limit, 1=Market
      execType: remainingQty === 0 ? "2" : "1", // 2=Fill, 1=PartialFill
      ordStatus: remainingQty === 0 ? "2" : "1",
      leavesQty: remainingQty,
      cumQty: filledQty,
      avgPx: avgFillPrice,
      lastQty: filledQty,
      lastPx: avgFillPrice,
      venue,
      counterparty,
      commission: commissionUSD,
      settlDate: sd,
      transactTime: new Date().toISOString(),
      ts: Date.now(),
    })
    .catch(() => {});
  return { filledQty, reason: remainingQty === 0 ? "filled" : "ioc" };
}

const consumer = await createTypedConsumer("ems-child-orders", [
  {
    topic: "orders.child",
    schema: OrderChildSchema,
    handler: handleChildOrder,
  },
  {
    topic: "orders.cancelled",
    schema: OrderCancelledSchema,
    handler: handleCancelled,
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.child", { err });
  return null;
});

logger.info(`Listening for orders.child on message bus (consumer=${consumer ? "ok" : "skipped"})`);

serveFetch({ port: PORT }, (req) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return corsOptions();
  if (url.pathname === "/health" && req.method === "GET") {
    return json({ service: "ems", version: VERSION, status: "ok" });
  }
  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
});
