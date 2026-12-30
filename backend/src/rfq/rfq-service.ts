import { rfqPool } from "#veta/db";
import { createExecIdGenerator } from "#veta/exec-id";
import "#veta/bootstrap";
/**
 * Fixed Income RFQ (Request for Quote) Service.
 * See platform/post-trade-rfq for the dealer-driven workflow details.
 */
import { CORS_HEADERS, corsOptions, json, jsonError, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createConsumer, createProducer } from "#veta/messaging";
import { settlementDate } from "#veta/settlement";
import { createChat, withChatRoutes } from "./chat-routes.ts";
import { createInMemoryChatStore, createPgChatStore } from "./chat-store.ts";
import type { RatesTrade } from "./rates-book.ts";
import {
  CLEARING_TOPICS,
  clearingSubmission,
  recordClearingResult,
  terminationFor,
} from "./rates-clearing.ts";
import { runLifecycle } from "./rates-lifecycle.ts";
import { createAnalyticsPricer } from "./rates-pricer.ts";
import { createRfqDesk, withRatesRfqRoutes } from "./rates-rfq-desk.ts";
import type { RatesRfq } from "./rates-rfq.ts";
import { withRatesRoutes } from "./rates-routes.ts";
import {
  computeDealerYieldAndPrice,
  isUstBond,
  selectBestQuote,
  specialisationBonus,
} from "./rfq-math.ts";
import { createInMemoryRfqStore, createPgRfqStore, type RfqStoreOps } from "./rfq-store.ts";
import {
  checkSellSideActor,
  checkSellSideTransition,
  computeMarkupPrice,
  type SellSideAction,
  type SellSideRfqState,
} from "./sellside-transitions.ts";

interface SellSideRfq {
  rfqId: string;
  state: SellSideRfqState;
  clientUserId: string;
  salesUserId?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  limitPrice?: number;
  // Dealer/pricing layer
  dealerBestPrice?: number; // best price from dealer sim or live price
  dealerBestYield?: number; // for bonds
  dealerSpreadBps?: number;
  // Sales markup
  salesMarkupBps?: number;
  clientQuotedPrice?: number; // price shown to client after markup
  // Rejection
  rejectedBy?: string;
  rejectionReason?: string;
  // Timestamps
  createdAt: number;
  salesRoutedAt?: number;
  salesMarkupAppliedAt?: number;
  clientConfirmedAt?: number;
  ts: number;
}

/** Prefix + creation time in base 36 + a sequence, so ids stay unique across restarts. */
const restartSafeId = (prefix: string, seq: number): string =>
  `${prefix}${Date.now().toString(36).toUpperCase()}${String(seq).padStart(3, "0")}`;

let ssRfqSeq = 1;
function nextSsRfqId(): string {
  return restartSafeId("SSRFQ", ssRfqSeq++);
}

const PORT = Number(process.env.RFQ_SERVICE_PORT) || 5_029;
const VERSION = process.env.COMMIT_SHA || "dev";
const ANALYTICS_URL = `http://${process.env.ANALYTICS_HOST ?? "localhost"}:${process.env.ANALYTICS_PORT ?? "5014"}`;

/** How long (ms) to collect dealer quotes before auto-executing the best. */
const QUOTE_WINDOW_MS = Number(process.env.RFQ_QUOTE_WINDOW_MS) || 3_000;

/** How long (ms) to keep completed RFQs in memory before pruning. */
const RFQ_RETENTION_MS = Number(process.env.RFQ_RETENTION_MS) || 300_000; // 5 minutes

interface DealerProfile {
  id: string;
  name: string;
  /** Base spread over mid-yield in bps, lower is tighter/better. */
  baseSpreadBps: number;
  /** How often this dealer responds (0–1). */
  responseRate: number;
  /** Response latency range [minMs, maxMs]. */
  latencyMs: [number, number];
  /** Specialisation: UST dealers quote tighter on treasuries, corp dealers on IG. */
  specialisation: "UST" | "Corp" | "all";
}

const DEALERS: DealerProfile[] = [
  {
    id: "GSCO",
    name: "Goldman Sachs",
    baseSpreadBps: 2.5,
    responseRate: 0.97,
    latencyMs: [60, 400],
    specialisation: "all",
  },
  {
    id: "MSCO",
    name: "Morgan Stanley",
    baseSpreadBps: 3.0,
    responseRate: 0.95,
    latencyMs: [80, 500],
    specialisation: "UST",
  },
  {
    id: "JPMS",
    name: "JPMorgan",
    baseSpreadBps: 2.8,
    responseRate: 0.96,
    latencyMs: [50, 350],
    specialisation: "all",
  },
  {
    id: "BAML",
    name: "BofA Securities",
    baseSpreadBps: 3.2,
    responseRate: 0.93,
    latencyMs: [100, 600],
    specialisation: "Corp",
  },
  {
    id: "CITI",
    name: "Citi",
    baseSpreadBps: 3.5,
    responseRate: 0.9,
    latencyMs: [120, 700],
    specialisation: "Corp",
  },
  {
    id: "BARX",
    name: "Barclays",
    baseSpreadBps: 3.8,
    responseRate: 0.88,
    latencyMs: [150, 800],
    specialisation: "UST",
  },
  {
    id: "DBSI",
    name: "Deutsche Bank",
    baseSpreadBps: 4.0,
    responseRate: 0.82,
    latencyMs: [200, 800],
    specialisation: "Corp",
  },
];

interface BondSpec {
  isin: string;
  symbol: string;
  description: string;
  couponRate: number;
  maturityDate: string;
  totalPeriods: number;
  periodsPerYear: number;
  faceValue: number;
  yieldAtOrder: number;
  creditRating: string;
}

interface RfqRequest {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  userRole?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  limitPrice: number;
  bondSpec: BondSpec;
  desk?: string;
  routedAt: number;
  ts: number;
}

interface DealerQuote {
  dealerId: string;
  dealerName: string;
  /** Clean price as fraction of face (e.g. 0.9923) */
  price: number;
  /** Yield to maturity (decimal) */
  yield: number;
  /** Spread over reference yield (bps) */
  spreadBps: number;
  /** Notional USD for this quote */
  notional: number;
  receivedAt: number;
}

type RfqState = "PENDING" | "QUOTED" | "EXECUTED" | "EXPIRED" | "NO_QUOTES";

interface RfqRecord {
  rfqId: string;
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  limitPrice: number;
  bondSpec: BondSpec;
  desk: string;
  state: RfqState;
  quotes: DealerQuote[];
  bestQuote?: DealerQuote;
  executedQuote?: DealerQuote;
  execId?: string;
  createdAt: number;
  executedAt?: number;
  expiresAt: number;
  settlementDate: string;
}

const usePg = Boolean(process.env.RFQ_DATABASE_URL ?? process.env.DATABASE_URL);
const rfqStore: RfqStoreOps<RfqRecord> = usePg
  ? createPgRfqStore<RfqRecord>(rfqPool, "rfq.rfq_records")
  : createInMemoryRfqStore<RfqRecord>();
const sellSideRfqStore: RfqStoreOps<SellSideRfq> = usePg
  ? createPgRfqStore<SellSideRfq>(rfqPool, "rfq.sell_side_rfqs")
  : createInMemoryRfqStore<SellSideRfq>();
const ratesTradeStore: RfqStoreOps<RatesTrade> = usePg
  ? createPgRfqStore<RatesTrade>(rfqPool, "rfq.rates_trades", "trade_id")
  : createInMemoryRfqStore<RatesTrade>();

const ratesRfqStore: RfqStoreOps<RatesRfq> = usePg
  ? createPgRfqStore<RatesRfq>(rfqPool, "rfq.rates_rfqs")
  : createInMemoryRfqStore<RatesRfq>();

let ratesSeq = 1;
function nextRatesTradeId(): string {
  return restartSafeId("RT", ratesSeq++);
}

let rfqSeq = 1;
const nextExecId = createExecIdGenerator("FI");

function nextRfqId(): string {
  return restartSafeId("RFQ", rfqSeq++);
}

const producer = await createProducer("rfq-service").catch((err) => {
  logger.warn("Redpanda unavailable, executions will not be published", { err });
  return null;
});

const consumer = await createConsumer("rfq-service-fi", ["orders.fi.rfq"]).catch((err) => {
  logger.warn("Cannot subscribe to orders.fi.rfq", { err });
  return null;
});

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Simulate a dealer generating a quote for an RFQ.
 * Returns null if the dealer declines to quote.
 */
async function simulateDealerQuote(
  dealer: DealerProfile,
  rfq: RfqRecord
): Promise<DealerQuote | null> {
  const [minMs, maxMs] = dealer.latencyMs;
  const latency = minMs + Math.random() * (maxMs - minMs);
  await sleep(latency);

  if (Date.now() >= rfq.expiresAt) return null;
  if (Math.random() > dealer.responseRate) return null;

  const spec = rfq.bondSpec;
  const isUst = isUstBond(spec);
  const bonus = specialisationBonus(dealer, isUst);

  const jitter = (Math.random() * 0.6 - 0.3) * dealer.baseSpreadBps;
  const spreadBps = Math.max(0.5, dealer.baseSpreadBps - bonus + jitter);

  const { yield: dealerYield, price } = computeDealerYieldAndPrice(spec, rfq.side, spreadBps);
  const notional = parseFloat((rfq.quantity * price * spec.faceValue).toFixed(2));

  return {
    dealerId: dealer.id,
    dealerName: dealer.name,
    price,
    yield: dealerYield,
    spreadBps: parseFloat(spreadBps.toFixed(2)),
    notional,
    receivedAt: Date.now(),
  };
}

async function executeRfq(rfq: RfqRecord, quote: DealerQuote): Promise<void> {
  if (rfq.state !== "PENDING" && rfq.state !== "QUOTED") return;

  const execId = nextExecId();
  const now = Date.now();
  const sd = settlementDate("fi");

  rfq.state = "EXECUTED";
  rfq.executedQuote = quote;
  rfq.execId = execId;
  rfq.executedAt = now;
  await rfqStore.set(rfq.rfqId, rfq);

  logger.info(
    `Execute ${execId}: ${rfq.side} ${rfq.quantity} ${rfq.asset} @ yield=${quote.yield.toFixed(
      4
    )} ` + `price=${quote.price.toFixed(6)} dealer=${quote.dealerId} notional=${quote.notional}`
  );

  // 1. rfq.executed, full RFQ trade record
  await producer
    ?.send("rfq.executed", {
      execId,
      rfqId: rfq.rfqId,
      orderId: rfq.orderId,
      clientOrderId: rfq.clientOrderId,
      userId: rfq.userId,
      asset: rfq.asset,
      side: rfq.side,
      quantity: rfq.quantity,
      price: quote.price,
      yield: quote.yield,
      spreadBps: quote.spreadBps,
      notional: quote.notional,
      dealerId: quote.dealerId,
      dealerName: quote.dealerName,
      bondSpec: rfq.bondSpec,
      desk: rfq.desk,
      settlementDate: sd,
      ts: now,
    })
    .catch(() => {});

  await producer
    ?.send("orders.filled", {
      execId,
      childId: `${rfq.orderId}-rfq-${now}`,
      parentOrderId: rfq.orderId,
      clientOrderId: rfq.clientOrderId,
      userId: rfq.userId,
      algo: "RFQ",
      asset: rfq.asset,
      side: rfq.side,
      requestedQty: rfq.quantity,
      filledQty: rfq.quantity,
      remainingQty: 0,
      avgFillPrice: parseFloat((quote.price * rfq.bondSpec.faceValue).toFixed(4)),
      midPrice: parseFloat((quote.price * rfq.bondSpec.faceValue).toFixed(4)),
      marketImpactBps: quote.spreadBps,
      venue: "RFQ",
      counterparty: quote.dealerId,
      liquidityFlag: "TAKER",
      commissionUSD: 0,
      secFeeUSD: rfq.side === "SELL" ? parseFloat((quote.notional * 0.000_008).toFixed(4)) : 0,
      finraTafUSD: 0,
      totalFeeUSD: rfq.side === "SELL" ? parseFloat((quote.notional * 0.000_008).toFixed(4)) : 0,
      settlementDate: sd,
      desk: rfq.desk,
      marketType: "otc",
      ts: now,
    })
    .catch(() => {});

  await producer
    ?.send("fix.execution", {
      execId,
      clOrdId: `${rfq.orderId}-rfq-${now}`,
      origClOrdId: rfq.orderId,
      symbol: rfq.asset,
      side: rfq.side === "BUY" ? "1" : "2",
      ordType: "2", // Limit
      execType: "2", // Fill
      ordStatus: "2", // Filled
      leavesQty: 0,
      cumQty: rfq.quantity,
      avgPx: parseFloat((quote.price * rfq.bondSpec.faceValue).toFixed(4)),
      lastQty: rfq.quantity,
      lastPx: parseFloat((quote.price * rfq.bondSpec.faceValue).toFixed(4)),
      venue: "RFQ",
      counterparty: quote.dealerId,
      commission: 0,
      settlDate: sd,
      transactTime: new Date(now).toISOString(),
      ts: now,
    })
    .catch(() => {});

  await producer
    ?.send("rfq.quote.update", {
      rfqId: rfq.rfqId,
      orderId: rfq.orderId,
      userId: rfq.userId,
      state: "EXECUTED",
      execId,
      executedQuote: quote,
      allQuotes: rfq.quotes,
      ts: now,
    })
    .catch(() => {});
}

async function expireRfq(rfq: RfqRecord): Promise<void> {
  const newState: RfqState = rfq.quotes.length > 0 ? "EXPIRED" : "NO_QUOTES";
  rfq.state = newState;
  await rfqStore.set(rfq.rfqId, rfq);
  logger.info(`RFQ ${rfq.rfqId} ${newState} (${rfq.quotes.length} quotes received)`);

  await producer
    ?.send("rfq.quote.update", {
      rfqId: rfq.rfqId,
      orderId: rfq.orderId,
      userId: rfq.userId,
      state: newState,
      allQuotes: rfq.quotes,
      ts: Date.now(),
    })
    .catch(() => {});

  // Publish orders.expired so journal marks the parent order
  await producer
    ?.send("orders.expired", {
      orderId: rfq.orderId,
      clientOrderId: rfq.clientOrderId,
      userId: rfq.userId,
      asset: rfq.asset,
      side: rfq.side,
      reason: newState === "NO_QUOTES" ? "rfq_no_quotes" : "rfq_expired",
      ts: Date.now(),
    })
    .catch(() => {});
}

async function processRfq(req: RfqRequest): Promise<void> {
  const now = Date.now();
  const rfqId = nextRfqId();
  const sd = settlementDate("fi");

  const rfq: RfqRecord = {
    rfqId,
    orderId: req.orderId,
    clientOrderId: req.clientOrderId,
    userId: req.userId,
    asset: req.asset,
    side: req.side,
    quantity: req.quantity,
    limitPrice: req.limitPrice,
    bondSpec: req.bondSpec,
    desk: req.desk ?? "fi",
    state: "PENDING",
    quotes: [],
    createdAt: now,
    expiresAt: now + QUOTE_WINDOW_MS,
    settlementDate: sd,
  };

  await rfqStore.set(rfqId, rfq);

  logger.info(
    `New RFQ ${rfqId}: ${req.side} ${req.quantity} ${req.asset} @ yield=${req.bondSpec.yieldAtOrder.toFixed(
      4
    )}`
  );

  // Notify frontend that RFQ is live
  await producer
    ?.send("rfq.quote.update", {
      rfqId,
      orderId: req.orderId,
      userId: req.userId,
      state: "PENDING",
      allQuotes: [],
      ts: now,
    })
    .catch(() => {});

  // Send to 4–5 dealers concurrently (random subset weighted by specialisation)
  const requestIsUst = isUstBond(req.bondSpec);
  const candidateDealers = DEALERS.filter((d) => {
    if (d.specialisation === "all") return true;
    return d.specialisation === "UST" ? requestIsUst : !requestIsUst;
  });
  // Always include all-rounder dealers; pick up to 2 specialist dealers
  const allRounders = candidateDealers.filter((d) => d.specialisation === "all");
  const specialists = candidateDealers.filter((d) => d.specialisation !== "all");
  const selectedSpecialists = specialists.sort(() => Math.random() - 0.5).slice(0, 2);
  const selectedDealers = [...allRounders, ...selectedSpecialists];

  // Fire all dealer requests concurrently; collect responses as they arrive
  const quotePromises = selectedDealers.map(async (dealer) => {
    const quote = await simulateDealerQuote(dealer, rfq);
    if (!quote) return;
    if (rfq.state !== "PENDING" && rfq.state !== "QUOTED") return;

    rfq.quotes.push(quote);
    rfq.state = "QUOTED";
    rfq.bestQuote = selectBestQuote(rfq.quotes, rfq.side);
    await rfqStore.set(rfq.rfqId, rfq);

    // Push live update to frontend on each incoming quote
    await producer
      ?.send("rfq.quote.update", {
        rfqId,
        orderId: req.orderId,
        userId: req.userId,
        state: "QUOTED",
        latestQuote: quote,
        bestQuote: rfq.bestQuote,
        allQuotes: rfq.quotes,
        ts: Date.now(),
      })
      .catch(() => {});
  });

  // Wait for quote window to close
  await Promise.all([Promise.allSettled(quotePromises), sleep(QUOTE_WINDOW_MS)]);

  // Auto-execute best quote, or expire
  if (rfq.state === "PENDING" || rfq.state === "QUOTED") {
    const best = selectBestQuote(rfq.quotes, rfq.side);
    if (best) {
      await executeRfq(rfq, best);
    } else {
      await expireRfq(rfq);
    }
  }
}

consumer?.onMessage((_topic, raw) => {
  const req = raw as RfqRequest;
  if (!req.bondSpec) {
    logger.warn(`Ignoring orders.fi.rfq without bondSpec: orderId=${req.orderId}`);
    return;
  }
  processRfq(req).catch((err) => logger.error("async error", { err }));
});

logger.info(`Listening for orders.fi.rfq on message bus (window=${QUOTE_WINDOW_MS}ms)`);
if (!usePg) {
  logger.warn(
    "RFQ store is in-process only — all active RFQs lost on restart; set RFQ_DATABASE_URL to enable Postgres persistence"
  );
}

setInterval(() => {
  void (async () => {
    const cutoff = Date.now() - RFQ_RETENTION_MS;
    const all = await rfqStore.values().catch(() => []);
    for (const rfq of all) {
      if (rfq.createdAt < cutoff) await rfqStore.delete(rfq.rfqId).catch(() => {});
    }
  })();
}, 60_000);

async function publishSsRfqUpdate(rfq: SellSideRfq): Promise<void> {
  await producer?.send("rfq.sellside.update", { ...rfq, ts: Date.now() }).catch(() => {});
}

let ratesRfqSeq = 1;
function nextRatesRfqId(): string {
  return restartSafeId("RR", ratesRfqSeq++);
}

const ratesPricer = createAnalyticsPricer(ANALYTICS_URL);

/** Sends a swap pending clearing to the CCP (see rates-clearing.ts). */
async function submitForClearing(trade: RatesTrade): Promise<void> {
  const submission = await clearingSubmission(ratesPricer, trade, Date.now());
  if (submission) await producer?.send(CLEARING_TOPICS.submit, submission).catch(() => {});
}

async function afterRatesBooking(trades: RatesTrade[]): Promise<void> {
  logger.info(`Booked ${trades.map((t) => `${t.tradeId} ${t.description}`).join("; ")}`);
  await Promise.all(
    trades.map((t) =>
      submitForClearing(t).catch((err) => logger.warn("clearing submit failed", { err }))
    )
  );
}

const RATES_LIFECYCLE_MS = Number(process.env.RATES_LIFECYCLE_MS) || 60_000;

const ratesLifecycle = (asOf: number) =>
  runLifecycle(
    {
      store: ratesTradeStore,
      pricer: ratesPricer,
      nextId: nextRatesTradeId,
      onBooked: afterRatesBooking,
      resubmit: submitForClearing,
      onMatured: async (trade) => {
        const termination = terminationFor(trade, "matured", Date.now());
        if (termination)
          await producer?.send(CLEARING_TOPICS.terminate, termination).catch(() => {});
      },
    },
    asOf
  );

setInterval(() => {
  ratesLifecycle(Date.now()).catch((err) => logger.warn("rates lifecycle failed", { err }));
}, RATES_LIFECYCLE_MS);

createConsumer("rfq-rates-clearing", [CLEARING_TOPICS.result])
  .then((c) =>
    c.onMessage((_topic, raw) => {
      recordClearingResult(ratesTradeStore, raw).catch((err) =>
        logger.warn("clearing result not recorded", { err })
      );
    })
  )
  .catch((err) => logger.warn(`Cannot subscribe to ${CLEARING_TOPICS.result}`, { err }));

const rfqDesk = createRfqDesk({
  store: ratesRfqStore,
  trades: ratesTradeStore,
  pricer: ratesPricer,
  nextRfqId: nextRatesRfqId,
  nextTradeId: nextRatesTradeId,
  now: Date.now,
  rng: Math.random,
  onBooked: afterRatesBooking,
});
rfqDesk.load().catch((err) => logger.warn("rates RFQ load failed", { err }));
setInterval(() => {
  rfqDesk.tick().catch((err) => logger.warn("rates RFQ tick failed", { err }));
}, 1_000);

let chatSeq = 1;
/** A prefix, the time in base 36 and a sequence: unique across restarts. */
function nextChatId(prefix: string): string {
  return `${prefix}${Date.now().toString(36).toUpperCase()}${String(chatSeq++).padStart(4, "0")}`;
}

const chat = createChat({
  store: usePg ? createPgChatStore(rfqPool) : createInMemoryChatStore(),
  desk: rfqDesk,
  now: Date.now,
  nextId: nextChatId,
});

/** serveFetch with the rates book (/rates/*), rates RFQs and desk chat (/chat/*) answered before the bond RFQ routes. */
function serveWithRates(
  options: { port: number },
  handler: (req: Request) => Promise<Response>
): void {
  serveFetch(
    options,
    withRatesRoutes(
      {
        store: ratesTradeStore,
        pricer: ratesPricer,
        nextId: nextRatesTradeId,
        now: Date.now,
        onBooked: afterRatesBooking,
        runLifecycle: ratesLifecycle,
      },
      withChatRoutes(chat, withRatesRfqRoutes(rfqDesk, handler))
    )
  );
}

const DESK_ROLES = new Set(["sales", "admin"]);

/** The gateway stamps actorId and actorRole from the session. */
const ownsOrWorksDesk = (body: Record<string, unknown>, ownerId: string | undefined): boolean =>
  (ownerId !== undefined && body.actorId === ownerId) || DESK_ROLES.has(String(body.actorRole));

/** A userId query narrows a lookup to records that user is party to. */
const hiddenFrom = (url: URL, ...parties: (string | undefined)[]): boolean => {
  const userId = url.searchParams.get("userId");
  return userId !== null && !parties.includes(userId);
};

type ActionBody = Record<string, unknown>;

const bodyOrEmpty = async (req: Request): Promise<ActionBody> =>
  ((await req.json().catch(() => null)) ?? {}) as ActionBody;

const CLOSED_TO_EXECUTION: Partial<Record<string, [string, number]>> = {
  EXECUTED: ["Already executed", 409],
  EXPIRED: ["RFQ has expired", 410],
  NO_QUOTES: ["RFQ has expired", 410],
};

/** Why the caller may not execute this RFQ now, or null if they may. */
function executeProblem(rfq: RfqRecord, body: ActionBody): Response | null {
  if (!ownsOrWorksDesk(body, rfq.userId)) return jsonError("forbidden", 403);
  const closed = CLOSED_TO_EXECUTION[rfq.state];
  return closed ? jsonError(...closed) : null;
}

/** Executes the quote of the dealer named in the body, or else the best one. */
async function executeChosen(rfq: RfqRecord, dealerId: unknown): Promise<Response> {
  const quote = dealerId
    ? rfq.quotes.find((q) => q.dealerId === dealerId)
    : selectBestQuote(rfq.quotes, rfq.side);
  if (!quote) {
    return dealerId
      ? jsonError("Dealer quote not found", 404)
      : jsonError("No quotes available yet", 425);
  }
  await executeRfq(rfq, quote);
  return json({ execId: rfq.execId, executedQuote: rfq.executedQuote });
}

async function manualExecute(req: Request, rfqId: string): Promise<Response> {
  const rfq = await rfqStore.get(rfqId);
  if (!rfq) return jsonError("Not found", 404);
  const body = await bodyOrEmpty(req);
  return executeProblem(rfq, body) ?? (await executeChosen(rfq, body.dealerId));
}

async function saveSellSide(rfq: SellSideRfq): Promise<Response> {
  rfq.ts = Date.now();
  await sellSideRfqStore.set(rfq.rfqId, rfq);
  await publishSsRfqUpdate(rfq);
  return json(rfq);
}

function routeToSales(rfq: SellSideRfq, body: ActionBody): Promise<Response> | Response {
  const salesUserId = body.salesUserId as string | undefined;
  if (!salesUserId) return jsonError("Missing salesUserId", 400);
  const basePrice = rfq.limitPrice ?? 0;
  const jitter = basePrice * (1 + (Math.random() - 0.5) * 0.01);
  rfq.salesUserId = salesUserId;
  rfq.dealerBestPrice = parseFloat(jitter.toFixed(4));
  rfq.state = "SALES_MARKUP";
  rfq.salesRoutedAt = Date.now();
  return saveSellSide(rfq);
}

function applyMarkup(rfq: SellSideRfq, body: ActionBody): Promise<Response> | Response {
  const salesUserId = body.salesUserId as string | undefined;
  const actorCheck = checkSellSideActor("markup", salesUserId, { salesUserId: rfq.salesUserId });
  if (!actorCheck.ok) return jsonError(actorCheck.error, actorCheck.status);
  const markupBps = Number(body.markupBps ?? 0);
  rfq.salesMarkupBps = markupBps;
  rfq.clientQuotedPrice = computeMarkupPrice(rfq.dealerBestPrice ?? 0, rfq.side, markupBps);
  rfq.state = "CLIENT_CONFIRMATION";
  rfq.salesMarkupAppliedAt = Date.now();
  return saveSellSide(rfq);
}

async function confirmByClient(rfq: SellSideRfq, body: ActionBody): Promise<Response> {
  const clientUserId = body.clientUserId as string | undefined;
  const actorCheck = checkSellSideActor("confirm", clientUserId, {
    clientUserId: rfq.clientUserId,
  });
  if (!actorCheck.ok) return jsonError(actorCheck.error, actorCheck.status);
  rfq.state = "CONFIRMED";
  rfq.clientConfirmedAt = Date.now();
  const response = await saveSellSide(rfq);
  await producer
    ?.send("orders.new", {
      orderId: `${rfq.rfqId}-ord`,
      clientOrderId: rfq.rfqId,
      userId: rfq.clientUserId,
      userRole: "external-client",
      asset: rfq.asset,
      side: rfq.side,
      quantity: rfq.quantity,
      limitPrice: rfq.clientQuotedPrice,
      strategy: "LIMIT",
      desk: "rfq",
      ts: Date.now(),
    })
    .catch(() => {});
  return response;
}

function rejectSellSide(rfq: SellSideRfq, body: ActionBody): Promise<Response> | Response {
  if (!ownsOrWorksDesk(body, rfq.clientUserId)) return jsonError("forbidden", 403);
  rfq.rejectedBy = body.rejectedBy as string | undefined;
  rfq.rejectionReason = body.reason as string | undefined;
  rfq.state = "REJECTED";
  return saveSellSide(rfq);
}

const SELLSIDE_ACTIONS = {
  route: routeToSales,
  markup: applyMarkup,
  confirm: confirmByClient,
  reject: rejectSellSide,
};

async function sellSideAction(
  req: Request,
  rfqId: string,
  action: SellSideAction
): Promise<Response> {
  const rfq = await sellSideRfqStore.get(rfqId);
  if (!rfq) return jsonError("Not found", 404);
  const stateCheck = checkSellSideTransition(action, rfq.state);
  if (!stateCheck.ok) return jsonError(stateCheck.error, stateCheck.status);
  return SELLSIDE_ACTIONS[action](rfq, await bodyOrEmpty(req));
}

serveWithRates({ port: PORT }, async (req) => {
  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === "OPTIONS") return corsOptions();

  if (path === "/health" && req.method === "GET") {
    return json({
      service: "rfq-service",
      version: VERSION,
      status: "ok",
    });
  }

  // GET /rfq, list recent RFQs (most recent first, capped at 100)
  if (path === "/rfq" && req.method === "GET") {
    const userId = url.searchParams.get("userId");
    let records = (await rfqStore.values()).sort((a, b) => b.createdAt - a.createdAt);
    if (userId) records = records.filter((r) => r.userId === userId);
    return json({ rfqs: records.slice(0, 100), total: records.length });
  }

  // GET /rfq/stats, must be checked before /rfq/:id to avoid "stats" being treated as an id
  if (path === "/rfq/stats" && req.method === "GET") {
    const all = await rfqStore.values();
    const byState = Object.fromEntries(
      [...new Set(all.map((r) => r.state))].map((s) => [s, all.filter((r) => r.state === s).length])
    );
    return json({
      service: "rfq-service",
      version: VERSION,
      total: all.length,
      byState,
      quoteWindowMs: QUOTE_WINDOW_MS,
      ts: Date.now(),
    });
  }

  // GET /rfq/:id, fetch a single RFQ
  const matchGet = path.match(/^\/rfq\/([^/]+)$/);
  if (matchGet && matchGet[1] !== "sellside" && req.method === "GET") {
    const rfq = await rfqStore.get(matchGet[1]);
    if (!rfq || hiddenFrom(url, rfq.userId)) return jsonError("Not found", 404);
    return json(rfq);
  }

  // POST /rfq/:id/execute, manually select a specific dealer quote
  const matchExec = path.match(/^\/rfq\/([^/]+)\/execute$/);
  if (matchExec && req.method === "POST") return manualExecute(req, matchExec[1]);

  // POST /rfq/sellside, client submits a sell-side RFQ
  if (path === "/rfq/sellside" && req.method === "POST") {
    let body: {
      clientUserId: string;
      asset: string;
      side: "BUY" | "SELL";
      quantity: number;
      limitPrice?: number;
    };
    try {
      body = await req.json();
    } catch {
      return jsonError("Invalid JSON body", 400);
    }
    const { clientUserId, asset, side, quantity, limitPrice } = body;
    if (!clientUserId || !asset || !side || !quantity) {
      return jsonError("Missing required fields: clientUserId, asset, side, quantity", 400);
    }
    const now = Date.now();
    const rfqId = nextSsRfqId();
    const rfq: SellSideRfq = {
      rfqId,
      state: "CLIENT_REQUEST",
      clientUserId,
      asset,
      side,
      quantity,
      limitPrice,
      createdAt: now,
      ts: now,
    };
    await sellSideRfqStore.set(rfqId, rfq);
    await publishSsRfqUpdate(rfq);
    logger.info(`New sell-side RFQ ${rfqId}: ${side} ${quantity} ${asset} from ${clientUserId}`);
    return json({ rfqId, state: rfq.state });
  }

  // GET /rfq/sellside/stats, must be before /rfq/sellside/:id
  if (path === "/rfq/sellside/stats" && req.method === "GET") {
    const ssAll = await sellSideRfqStore.values();
    const byState = Object.fromEntries(
      [...new Set(ssAll.map((r) => r.state))].map((s) => [
        s,
        ssAll.filter((r) => r.state === s).length,
      ])
    );
    return json({ total: ssAll.length, byState });
  }

  // GET /rfq/sellside, list sell-side RFQs
  if (path === "/rfq/sellside" && req.method === "GET") {
    const userId = url.searchParams.get("userId");
    const stateFilter = url.searchParams.get("state");
    let records = (await sellSideRfqStore.values()).sort((a, b) => b.createdAt - a.createdAt);
    if (userId) {
      records = records.filter((r) => r.clientUserId === userId || r.salesUserId === userId);
    }
    if (stateFilter) records = records.filter((r) => r.state === stateFilter);
    return json({ rfqs: records, total: records.length });
  }

  // Action routes: /rfq/sellside/:id/(route|markup|confirm|reject)
  const ssActionMatch = path.match(/^\/rfq\/sellside\/([^/]+)\/(route|markup|confirm|reject)$/);
  if (ssActionMatch && req.method === "PUT") {
    return sellSideAction(req, ssActionMatch[1], ssActionMatch[2] as SellSideAction);
  }

  // GET /rfq/sellside/:id, get one sell-side RFQ
  const ssIdMatch = path.match(/^\/rfq\/sellside\/([^/]+)$/);
  if (ssIdMatch && req.method === "GET") {
    const rfq = await sellSideRfqStore.get(ssIdMatch[1]);
    if (!rfq || hiddenFrom(url, rfq.clientUserId, rfq.salesUserId))
      return jsonError("Not found", 404);
    return json(rfq);
  }

  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
});
