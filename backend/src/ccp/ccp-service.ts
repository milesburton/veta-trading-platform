import "#veta/bootstrap";
/**
 * Central Counterparty Clearing (CCP) Service.
 * See platform/post-trade-ccp for novation, margin, and settlement details.
 */
import { CORS_HEADERS, corsOptions, json, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createConsumer, createProducer } from "#veta/messaging";
import { isDesk, settlementDate } from "#veta/settlement";
import {
  computeInitialMargin,
  computeMarginCall,
  computeMarginRelease,
  type MarginAccount,
  updatePosition,
} from "./margin-math.ts";
import {
  type ClearedSwap,
  clearedSwap,
  type SwapSubmission,
  submissionProblem,
} from "./swap-clearing.ts";

const PORT = Number(process.env.CCP_SERVICE_PORT) || 5_028;
const VERSION = process.env.COMMIT_SHA || "dev";
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5_000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";

/** How often to run the settlement sweep (ms). */
const SETTLEMENT_SWEEP_MS = Number(process.env.CCP_SETTLEMENT_SWEEP_MS) || 30_000;

/** How often to mark-to-market margin positions (ms). */
const MARGIN_MTM_MS = Number(process.env.CCP_MARGIN_MTM_MS) || 10_000;

interface Fill {
  execId: string;
  childId?: string;
  parentOrderId?: string;
  clientOrderId?: string;
  userId?: string;
  algo?: string;
  asset: string;
  side: "BUY" | "SELL";
  filledQty: number;
  avgFillPrice: number;
  venue?: string;
  counterparty?: string;
  settlementDate?: string;
  desk?: string;
  marketType?: string;
  ts: number;
}

interface RfqExecution {
  execId: string;
  rfqId: string;
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  notional: number;
  dealerId: string;
  settlementDate?: string;
  desk?: string;
  ts: number;
}

interface NovationLeg {
  legId: string;
  tradeId: string;
  execId: string;
  userId: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  notional: number;
  desk: string;
  marketType: string;
  originalCounterparty: string;
  settlementDate: string;
  createdAt: number;
  settled: boolean;
}

interface SettlementObligation {
  obligationId: string;
  legId: string;
  userId: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  notional: number;
  desk: string;
  settlementDate: string;
  settled: boolean;
  settledAt?: number;
}

const novationLegs = new Map<string, NovationLeg>();
const marginAccounts = new Map<string, MarginAccount>();
const settlementQueue = new Map<string, SettlementObligation>();

const clearedSwaps = new Map<string, ClearedSwap>(); // by the rfq service's trade id

let swapSeq = 1;
let tradeSeq = 1;
let legSeq = 1;
let obligationSeq = 1;

let totalNovated = 0;
let totalSettled = 0;
let totalMarginCalls = 0;

function nextTradeId(): string {
  return `CCP-T${String(tradeSeq++).padStart(8, "0")}`;
}
function nextLegId(): string {
  return `CCP-L${String(legSeq++).padStart(8, "0")}`;
}
function nextObligationId(): string {
  return `CCP-O${String(obligationSeq++).padStart(8, "0")}`;
}

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
marketClient.start();

const producer = await createProducer("ccp-service").catch((err) => {
  logger.warn("Redpanda unavailable", { err });
  return null;
});

const fillsConsumer = await createConsumer("ccp-fills", ["orders.filled"]).catch((err) => {
  logger.warn("Cannot subscribe to orders.filled", { err });
  return null;
});

const rfqConsumer = await createConsumer("ccp-rfq", ["rfq.executed"]).catch((err) => {
  logger.warn("Cannot subscribe to rfq.executed", { err });
  return null;
});

const swapConsumer = await createConsumer("ccp-rates", [
  "rates.clearing.submit",
  "rates.clearing.terminate",
]).catch((err) => {
  logger.warn("Cannot subscribe to rates clearing", { err });
  return null;
});

function getOrCreateMarginAccount(userId: string): MarginAccount {
  let acct = marginAccounts.get(userId);
  if (!acct) {
    acct = {
      userId,
      initialMarginPosted: 0,
      unrealisedPnl: 0,
      netMarginRequired: 0,
      positions: {},
      costBasis: {},
      lastUpdated: Date.now(),
    };
    marginAccounts.set(userId, acct);
  }
  return acct;
}

async function postInitialMargin(
  userId: string,
  desk: string,
  notional: number,
  asset: string,
  side: "BUY" | "SELL",
  qty: number,
  price: number,
  execId: string
): Promise<void> {
  const acct = getOrCreateMarginAccount(userId);
  const marginRequired = computeInitialMargin(desk, notional);

  acct.initialMarginPosted += marginRequired;
  acct.netMarginRequired += marginRequired;
  acct.lastUpdated = Date.now();

  updatePosition(acct, asset, side, qty, price);

  await producer
    ?.send("ccp.margin", {
      type: "initial",
      userId,
      asset,
      desk,
      marginRequired,
      totalMarginPosted: acct.initialMarginPosted,
      notional,
      execId,
      ts: Date.now(),
    })
    .catch(() => {});

  totalMarginCalls++;
}

async function novate(
  execId: string,
  userId: string,
  asset: string,
  side: "BUY" | "SELL",
  quantity: number,
  price: number,
  notional: number,
  desk: string,
  marketType: string,
  originalCounterparty: string,
  settlDate: string
): Promise<void> {
  const tradeId = nextTradeId();
  const legId = nextLegId();
  const obligationId = nextObligationId();
  const now = Date.now();

  const leg: NovationLeg = {
    legId,
    tradeId,
    execId,
    userId,
    asset,
    side,
    quantity,
    price,
    notional,
    desk,
    marketType,
    originalCounterparty,
    settlementDate: settlDate,
    createdAt: now,
    settled: false,
  };

  novationLegs.set(legId, leg);

  const obligation: SettlementObligation = {
    obligationId,
    legId,
    userId,
    asset,
    side,
    quantity,
    price,
    notional,
    desk,
    settlementDate: settlDate,
    settled: false,
  };
  settlementQueue.set(obligationId, obligation);

  totalNovated++;

  logger.info(
    `Novated ${tradeId}: ${side} ${quantity} ${asset} @ ${price} ` +
      `desk=${desk} user=${userId} settle=${settlDate}`
  );

  await producer
    ?.send("ccp.novation", {
      tradeId,
      legId,
      execId,
      userId,
      asset,
      side,
      quantity,
      price,
      notional,
      desk,
      marketType,
      originalCounterparty,
      ccpCounterparty: "VETA-CCP",
      settlementDate: settlDate,
      ts: now,
    })
    .catch(() => {});

  await producer
    ?.send("ccp.settlement.queued", {
      obligationId,
      legId,
      tradeId,
      userId,
      asset,
      side,
      quantity,
      price,
      notional,
      desk,
      settlementDate: settlDate,
      ts: now,
    })
    .catch(() => {});

  await postInitialMargin(userId, desk, notional, asset, side, quantity, price, execId);
}

fillsConsumer?.onMessage((_topic, raw) => {
  const fill = raw as Fill;
  if (!fill.execId || !fill.userId || !fill.asset || !fill.filledQty || !fill.avgFillPrice) return;
  if (fill.filledQty <= 0) return;

  const desk = fill.desk ?? "equity";
  const marketType = fill.marketType ?? "lit";
  const notional = parseFloat((fill.filledQty * fill.avgFillPrice).toFixed(2));
  const counterparty = fill.counterparty ?? "UNKNOWN";

  const settlDate = fill.settlementDate ?? settlementDate(isDesk(desk) ? desk : "equity");

  novate(
    fill.execId,
    fill.userId,
    fill.asset,
    fill.side,
    fill.filledQty,
    fill.avgFillPrice,
    notional,
    desk,
    marketType,
    counterparty,
    settlDate
  ).catch((err) => logger.error("async error", { err }));
});

rfqConsumer?.onMessage((_topic, raw) => {
  const exec = raw as RfqExecution;
  if (!exec.execId || !exec.userId || !exec.asset || !exec.quantity || !exec.price) return;

  const desk = exec.desk ?? "fi";
  const settlDate = exec.settlementDate ?? settlementDate(isDesk(desk) ? desk : "fi");

  novate(
    exec.execId,
    exec.userId,
    exec.asset,
    exec.side,
    exec.quantity,
    exec.price,
    exec.notional,
    desk,
    "otc",
    exec.dealerId,
    settlDate
  ).catch((err) => logger.error("async error", { err }));
});

async function sendClearingResult(result: Record<string, unknown>): Promise<void> {
  await producer?.send("rates.clearing.result", { ...result, ts: Date.now() }).catch(() => {});
}

const clearedResult = (c: ClearedSwap) => ({
  tradeId: c.tradeId,
  status: "cleared",
  ccpTradeId: c.ccpTradeId,
  initialMargin: c.initialMargin,
});

function adjustSwapMargin(userId: string, delta: number): MarginAccount {
  const acct = getOrCreateMarginAccount(userId);
  acct.initialMarginPosted = Math.max(0, acct.initialMarginPosted + delta);
  acct.netMarginRequired = Math.max(0, acct.netMarginRequired + delta);
  acct.lastUpdated = Date.now();
  return acct;
}

/** Novates a submitted swap; a resubmission of a cleared swap gets the same answer again. */
async function clearSwap(s: SwapSubmission): Promise<void> {
  const problem = submissionProblem(s);
  if (problem)
    return sendClearingResult({ tradeId: s.tradeId, status: "rejected", reason: problem });
  const existing = clearedSwaps.get(s.tradeId);
  if (existing) return sendClearingResult(clearedResult(existing));
  const cleared = clearedSwap(s, `CCP-S${String(swapSeq++).padStart(8, "0")}`, Date.now());
  clearedSwaps.set(s.tradeId, cleared);
  const acct = adjustSwapMargin(s.userId, cleared.initialMargin);
  totalNovated++;
  logger.info(
    `Cleared swap ${cleared.ccpTradeId} (${s.tradeId}): ${s.description} IM=${cleared.initialMargin}`
  );
  await producer
    ?.send("ccp.novation", {
      tradeId: cleared.ccpTradeId,
      execId: s.tradeId,
      userId: s.userId,
      asset: s.description,
      notional: cleared.notional,
      desk: "fi",
      marketType: "otc-swap",
      originalCounterparty: s.counterparty,
      ccpCounterparty: "VETA-CCP",
      ts: cleared.clearedAt,
    })
    .catch(() => {});
  await producer
    ?.send("ccp.margin", {
      type: "initial",
      userId: s.userId,
      asset: s.description,
      desk: "fi",
      marginRequired: cleared.initialMargin,
      totalMarginPosted: acct.initialMarginPosted,
      notional: cleared.notional,
      execId: s.tradeId,
      ts: Date.now(),
    })
    .catch(() => {});
  return sendClearingResult(clearedResult(cleared));
}

/** A matured swap leaves the CCP and its initial margin is released. */
const liveSwap = (tradeId: unknown): ClearedSwap | undefined => {
  const cleared = clearedSwaps.get(String(tradeId));
  return cleared?.terminatedAt ? undefined : cleared;
};

async function terminateSwap(raw: { tradeId?: string; reason?: string }): Promise<void> {
  const cleared = liveSwap(raw.tradeId);
  if (!cleared) return;
  cleared.terminatedAt = Date.now();
  const acct = adjustSwapMargin(cleared.userId, -cleared.initialMargin);
  await producer
    ?.send("ccp.margin", {
      type: "release",
      userId: cleared.userId,
      asset: cleared.description,
      marginReleased: cleared.initialMargin,
      totalMarginPosted: acct.initialMarginPosted,
      execId: cleared.tradeId,
      ts: Date.now(),
    })
    .catch(() => {});
  await sendClearingResult({
    tradeId: cleared.tradeId,
    status: "terminated",
    ccpTradeId: cleared.ccpTradeId,
    reason: raw.reason ?? "matured",
  });
}

swapConsumer?.onMessage((topic, raw) => {
  const handle = topic === "rates.clearing.terminate" ? terminateSwap : clearSwap;
  handle(raw as SwapSubmission).catch((err) => logger.error("swap clearing failed", { err }));
});

async function runSettlementSweep(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);

  for (const [id, obligation] of settlementQueue) {
    if (obligation.settled) continue;
    if (obligation.settlementDate > today) continue;

    obligation.settled = true;
    obligation.settledAt = Date.now();

    // Mark the novation leg as settled
    const leg = novationLegs.get(obligation.legId);
    if (leg) leg.settled = true;

    // Release initial margin for this position
    const acct = marginAccounts.get(obligation.userId);
    if (acct) {
      const release = computeMarginRelease(obligation.desk, obligation.notional);
      acct.initialMarginPosted = Math.max(0, acct.initialMarginPosted - release);
      acct.netMarginRequired = Math.max(0, acct.netMarginRequired - release);
      // Remove settled position from the account
      const sign = obligation.side === "BUY" ? 1 : -1;
      const pos = acct.positions[obligation.asset] ?? 0;
      const newPos = pos - sign * obligation.quantity;
      if (Math.abs(newPos) < 0.0001) {
        delete acct.positions[obligation.asset];
        delete acct.costBasis[obligation.asset];
      } else {
        acct.positions[obligation.asset] = newPos;
      }
      acct.lastUpdated = Date.now();
    }

    totalSettled++;

    logger.info(
      `Settled ${obligation.obligationId}: ${obligation.side} ${obligation.quantity} ${obligation.asset}`
    );

    await producer
      ?.send("ccp.settlement.complete", {
        obligationId: id,
        legId: obligation.legId,
        userId: obligation.userId,
        asset: obligation.asset,
        side: obligation.side,
        quantity: obligation.quantity,
        price: obligation.price,
        notional: obligation.notional,
        desk: obligation.desk,
        settlementDate: obligation.settlementDate,
        settledAt: obligation.settledAt,
        ts: Date.now(),
      })
      .catch(() => {});

    // Clean up settled obligations older than 24h
    settlementQueue.delete(id);
  }
}

async function runMarginMtM(): Promise<void> {
  const tick = marketClient.getLatest();
  const now = Date.now();

  for (const [userId, acct] of marginAccounts) {
    const result = computeMarginCall(acct, tick.prices);
    acct.unrealisedPnl = result.unrealisedPnl;

    if (result.variationCall !== null) {
      totalMarginCalls++;
      await producer
        ?.send("ccp.margin", {
          type: "variation",
          userId,
          variationCall: result.variationCall,
          effectiveMargin: result.effectiveMargin,
          maintenanceRequired: result.maintenanceRequired,
          unrealisedPnl: acct.unrealisedPnl,
          ts: now,
        })
        .catch(() => {});
    }

    acct.lastUpdated = now;
  }
}

setInterval(() => {
  runSettlementSweep().catch((err) => logger.error("async error", { err }));
}, SETTLEMENT_SWEEP_MS);
setInterval(() => {
  runMarginMtM().catch((err) => logger.error("async error", { err }));
}, MARGIN_MTM_MS);

logger.info(`Listening for orders.filled, rfq.executed and rates clearing`);
logger.info(`Settlement sweep=${SETTLEMENT_SWEEP_MS}ms  MtM=${MARGIN_MTM_MS}ms`);

const emptyAccount = (userId: string) => ({
  userId,
  initialMarginPosted: 0,
  unrealisedPnl: 0,
  netMarginRequired: 0,
  positions: {},
  costBasis: {},
});

const pendingObligations = () => [...settlementQueue.values()].filter((o) => !o.settled);

const forUser = <T extends { userId: string }>(rows: T[], userId: string | null): T[] =>
  userId ? rows.filter((r) => r.userId === userId) : rows;

function stats(): Response {
  const pending = pendingObligations();
  const pendingByDate = pending.reduce<Record<string, number>>((acc, o) => {
    acc[o.settlementDate] = (acc[o.settlementDate] ?? 0) + 1;
    return acc;
  }, {});
  return json({
    service: "ccp-service",
    version: VERSION,
    totalNovated,
    totalSettled,
    totalMarginCalls,
    pendingObligations: pending.length,
    pendingByDate,
    marginAccountCount: marginAccounts.size,
    clearedSwaps: [...clearedSwaps.values()].filter((c) => !c.terminatedAt).length,
    ts: Date.now(),
  });
}

/** Cleared rates swaps, live first. */
function swapsList(url: URL): Response {
  const swaps = forUser([...clearedSwaps.values()], url.searchParams.get("userId")).sort(
    (a, b) =>
      Number(Boolean(a.terminatedAt)) - Number(Boolean(b.terminatedAt)) || b.clearedAt - a.clearedAt
  );
  return json({ swaps, total: swaps.length });
}

function settlementsList(url: URL): Response {
  const obligations = forUser(pendingObligations(), url.searchParams.get("userId")).sort((a, b) =>
    a.settlementDate.localeCompare(b.settlementDate)
  );
  return json({ obligations, total: obligations.length });
}

function settlementsOn(date: string, url: URL): Response {
  const onDate = [...settlementQueue.values()].filter((o) => o.settlementDate === date);
  const obligations = forUser(onDate, url.searchParams.get("userId"));
  return json({ date, obligations, total: obligations.length });
}

interface GetRoute {
  path: RegExp;
  handle: (match: RegExpMatchArray, url: URL) => Response;
}

/** The CCP's read-only HTTP API. */
const GET_ROUTES: GetRoute[] = [
  {
    path: /^\/health$/,
    handle: () => json({ service: "ccp-service", version: VERSION, status: "ok" }),
  },
  { path: /^\/ccp\/stats$/, handle: stats },
  {
    path: /^\/ccp\/margin\/([^/]+)$/,
    handle: (m) => json(marginAccounts.get(m[1]) ?? emptyAccount(m[1])),
  },
  { path: /^\/ccp\/swaps$/, handle: (_m, url) => swapsList(url) },
  { path: /^\/ccp\/settlements$/, handle: (_m, url) => settlementsList(url) },
  {
    path: /^\/ccp\/settlements\/(\d{4}-\d{2}-\d{2})$/,
    handle: (m, url) => settlementsOn(m[1], url),
  },
];

const routeFor = (path: string) =>
  GET_ROUTES.map((route) => ({ route, match: path.match(route.path) })).find(
    (hit): hit is { route: GetRoute; match: RegExpMatchArray } => hit.match !== null
  );

const notFound = () => new Response("Not Found", { status: 404, headers: CORS_HEADERS });

function handleRequest(req: Request): Response {
  if (req.method === "OPTIONS") return corsOptions();
  const url = new URL(req.url);
  const hit = req.method === "GET" ? routeFor(url.pathname) : undefined;
  return hit ? hit.route.handle(hit.match, url) : notFound();
}

serveFetch({ port: PORT }, handleRequest);
