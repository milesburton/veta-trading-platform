import "#veta/bootstrap";
import { auditPool, journalPool } from "#veta/db";
import { deskMask, formatMask, viewerFromHeaders } from "#veta/entitlements";
import { applyExprGroup, applySort } from "#veta/grid-query";
import { CORS_HEADERS, corsOptions, json, jsonError, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createConsumer, createProducer } from "#veta/messaging";
import type { GridQueryRequest, GridQueryResponse } from "#veta/types/grid-query";
import { appendAudit, auditHead, firstBrokenSeq, listAudit } from "../lib/audit.ts";
import { isPivotField, pivotOrders, summariseOrders } from "../lib/grid-summary.ts";
import { createDeskResolver } from "../lib/order-desks.ts";
import {
  appendRegulatoryEvent,
  firstBrokenRegulatorySeq,
  isRegulatoryTopic,
  regulatoryEventsBetween,
  regulatoryHead,
  regulatorySubmissions,
} from "../lib/regulatory-records.ts";
import { createS3Client } from "../lib/s3.ts";
import { AUDIT_TOPICS, toAuditEvent } from "./audit-ingest.ts";
import { ingestTick, serveCandles } from "./candles.ts";
import { createSingleFlightCache } from "./data-depth-cache.ts";
import { type ArchivedExecution, fillEventId, missingFillPayloads } from "./fill-reconciliation.ts";
import { computeLatencyMetrics } from "./latency-metrics.ts";
import { BACKFILL_SQL, backfillMasks, toBatchResult } from "./mask-backfill.ts";
import { decodeOrderId, summariseFills } from "./order-progress.ts";
import { reconstructOrdersFromRows } from "./order-reconstruction.ts";
import { eventScope, viewerIdOf, visibleOrders } from "./order-visibility.ts";
import { exportMissingDays } from "./regulatory-export.ts";
import { hotRetentionMs, pruneJournalEvents, resolveRetention } from "./retention.ts";
import {
  buildTransactionReports,
  parseReportDate,
  toCsv,
  UNSUPPORTED_FIELDS,
} from "./transaction-report.ts";

const PORT = Number(process.env.JOURNAL_PORT) || 5_009;
const RETENTION = resolveRetention(process.env);
const RETENTION_DAYS = RETENTION.hotDays;
const RETENTION_MS = hotRetentionMs(RETENTION_DAYS);
const RETENTION_DRY_RUN = RETENTION.dryRun;
const VERSION = process.env.COMMIT_SHA || "dev";
const DATA_DEPTH_TTL_MS = 60_000;

const CONSUME_TOPICS = [
  "orders.submitted",
  "orders.routed",
  "orders.child",
  "orders.child.done",
  "orders.filled",
  "orders.expired",
  "orders.rejected",
  "orders.cancelled",
];

interface KafkaEventValue {
  ts?: number;
  childId?: string;
  orderId?: string;
  token?: string;
  clientOrderId?: string;
  userId?: string;
  algo?: string;
  asset?: string;
  side?: string;
  parentOrderId?: string;
  quantity?: number;
  requestedQty?: number;
  limitPrice?: number;
  avgFillPrice?: number;
  fillPrice?: number;
  filledQty?: number;
  marketPrice?: number;
  marketImpactBps?: number;
  algoParams?: Record<string, unknown>;
  tsMicros?: number;
  [key: string]: unknown;
}

function extractFields(topic: string, value: KafkaEventValue) {
  const baseId = value.childId ?? value.orderId ?? value.token ?? value.clientOrderId ?? null;
  const execSuffix = topic === "orders.filled" && value.execId ? `:${value.execId}` : "";
  return {
    event_id: baseId ? `${topic}:${baseId}${execSuffix}` : null,
    user_id: value.userId ?? null,
    algo: value.algo ?? null,
    instrument: value.asset ?? null,
    side: value.side ?? null,
    order_id: value.orderId ?? value.parentOrderId ?? null,
    child_id: value.childId ?? null,
    quantity: value.quantity ?? value.requestedQty ?? null,
    limit_price: value.limitPrice ?? null,
    fill_price: value.avgFillPrice ?? value.fillPrice ?? null,
    filled_qty: value.filledQty ?? null,
    market_price: value.marketPrice ?? null,
    market_impact_bps: value.marketImpactBps ?? null,
    algo_params: value.algoParams ?? null,
    ts_micros: value.tsMicros ?? null,
  };
}

type PendingRow = [
  string | null,
  string,
  Date,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  unknown,
  unknown,
  Date,
  number | null,
  string | null,
  string,
  string,
];

const writeQueue: PendingRow[] = [];

const deskResolver = createDeskResolver(async (orderId) => {
  const client = await journalPool.connect();
  try {
    const { rows } = await client.queryArray(
      "SELECT desk FROM journal.events WHERE order_id = $1 AND desk IS NOT NULL LIMIT 1",
      [orderId]
    );
    return (rows[0]?.[0] as string | undefined) ?? null;
  } finally {
    client.release();
  }
});

// A row whose desk is unknown gets no groups: only its owner, admin and compliance see it.
const visibleTo = (desk: string | null): string => formatMask(desk ? deskMask(desk) : 0n);
let pruneScheduled = false;
let flushing = false;
const FLUSH_BATCH_SIZE = 20;

function invalidateOrdersCache() {
  _ordersCache = null;
}

async function flushWriteQueue() {
  if (flushing || writeQueue.length === 0) return;
  flushing = true;
  const batch = writeQueue.splice(0, FLUSH_BATCH_SIZE);
  const client = await journalPool.connect();
  try {
    await client.queryArray("BEGIN");
    for (const row of batch) {
      await client.queryArray(
        `INSERT INTO journal.events
           (event_id, event_type, ts, user_id, algo, instrument, side, order_id, child_id,
            quantity, limit_price, fill_price, filled_qty, market_price, market_impact_bps,
            algo_params, raw, arrived_at, ts_micros, desk, visible_to, requires)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
                 $21::bigint,$22::bigint)
         ON CONFLICT (event_id) DO NOTHING`,
        row
      );
    }
    await client.queryArray("COMMIT");
    invalidateOrdersCache();
  } catch {
    await client.queryArray("ROLLBACK").catch(() => {});
  } finally {
    client.release();
    flushing = false;
  }

  if (!pruneScheduled) {
    pruneScheduled = true;
    setTimeout(async () => {
      pruneScheduled = false;
      const c = await journalPool.connect();
      try {
        await pruneJournalEvents(c, RETENTION_MS, { dryRun: RETENTION_DRY_RUN });
      } catch {
        /* ignore */
      } finally {
        c.release();
      }
    }, 5_000);
  }
}

setInterval(() => {
  flushWriteQueue().catch(() => {});
}, 50);

async function pruneOldEvents(): Promise<void> {
  const c = await journalPool.connect();
  try {
    const removed = await pruneJournalEvents(c, RETENTION_MS, { dryRun: RETENTION_DRY_RUN });
    if (!RETENTION_DRY_RUN) {
      await c.queryArray("VACUUM journal.events").catch(() => {});
      logger.info(`Prune: removed ${removed} events older than ${RETENTION_DAYS}d`);
    } else {
      logger.info(`Prune dry-run: would remove ${removed} events older than ${RETENTION_DAYS}d`);
    }
  } catch (err) {
    logger.warn("Prune failed", { err: err as Error });
  } finally {
    c.release();
  }
}

const PRUNE_INTERVAL_MS = Number(process.env.JOURNAL_PRUNE_INTERVAL_MS) || 60 * 60 * 1_000;
setTimeout(() => pruneOldEvents().catch(() => {}), 30_000);
setInterval(() => pruneOldEvents().catch(() => {}), PRUNE_INTERVAL_MS);

async function runBackfillBatch(afterId: number, upToId: number, limit: number) {
  const c = await journalPool.connect();
  try {
    const { rows } = await c.queryArray(BACKFILL_SQL, [afterId, upToId, limit]);
    return toBatchResult(rows[0]);
  } finally {
    c.release();
  }
}

async function backfillJournalMasks(): Promise<void> {
  try {
    const c = await journalPool.connect();
    const { rows } = await c
      .queryArray("SELECT COALESCE(max(id), 0) FROM journal.events")
      .finally(() => c.release());
    const updated = await backfillMasks(runBackfillBatch, Number(rows[0]?.[0] ?? 0));
    logger.info(`Mask backfill: ${updated} journal rows given a desk mask`);
  } catch (err) {
    logger.warn("Mask backfill failed", { err: err as Error });
  }
}

setTimeout(() => void backfillJournalMasks(), 60_000);

const REGULATORY_WRITE_ATTEMPTS = 3;

async function persistRegulatoryRecord(
  topic: string,
  value: KafkaEventValue,
  fields: ReturnType<typeof extractFields>,
  ts: Date
): Promise<void> {
  if (!isRegulatoryTopic(topic) || !fields.event_id) return;
  const event = {
    eventId: fields.event_id,
    eventType: topic,
    ts: ts.getTime(),
    orderId: fields.order_id,
    childId: fields.child_id,
    payload: value as Record<string, unknown>,
  };
  for (let attempt = 1; attempt <= REGULATORY_WRITE_ATTEMPTS; attempt++) {
    try {
      await appendRegulatoryEvent(auditPool, event);
      return;
    } catch (err) {
      if (attempt === REGULATORY_WRITE_ATTEMPTS) {
        logger.error("Failed to persist regulatory record", {
          topic,
          eventId: event.eventId,
          err,
        });
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
}

async function ingest(topic: string, value: KafkaEventValue): Promise<void> {
  const arrivedAt = new Date();
  const ts = new Date(value.ts ?? arrivedAt.getTime());
  const fields = extractFields(topic, value);
  await persistRegulatoryRecord(topic, value, fields, ts);
  const desk = await deskResolver.resolve(
    fields.order_id,
    typeof value.desk === "string" ? value.desk : null
  );
  writeQueue.push([
    fields.event_id,
    topic,
    ts,
    fields.user_id,
    fields.algo,
    fields.instrument,
    fields.side,
    fields.order_id,
    fields.child_id,
    fields.quantity,
    fields.limit_price,
    fields.fill_price,
    fields.filled_qty,
    fields.market_price,
    fields.market_impact_bps,
    fields.algo_params,
    value,
    arrivedAt,
    fields.ts_micros,
    desk,
    visibleTo(desk),
    "0",
  ]);
}

const FIX_ARCHIVE_URL = `http://${process.env.FIX_ARCHIVE_HOST ?? "localhost"}:${process.env.FIX_ARCHIVE_PORT ?? "5012"}`;

async function reconcileFillsFromArchive(): Promise<void> {
  try {
    const res = await fetch(`${FIX_ARCHIVE_URL}/executions`);
    if (!res.ok) return;
    const executions = (await res.json()) as ArchivedExecution[];

    const incomingEventIds = executions.map((ex) => fillEventId(ex.clOrdId, ex.execId));
    const client = await journalPool.connect();
    let reconciled = 0;
    try {
      const { rows } = await client.queryArray(
        `SELECT event_id FROM journal.events
         WHERE event_type = 'orders.filled' AND event_id = ANY($1)`,
        [incomingEventIds]
      );
      const existing = new Set(rows.map((r) => r[0] as string));
      for (const payload of missingFillPayloads(executions, existing)) {
        await ingest("orders.filled", payload as KafkaEventValue);
        reconciled++;
      }
    } finally {
      client.release();
    }

    if (reconciled > 0) {
      logger.info(`Reconciled ${reconciled} missing fill(s) from fix-archive`);
    }
  } catch (err) {
    logger.warn("Fill reconciliation failed", { err: err as Error });
  }
}

setTimeout(() => reconcileFillsFromArchive(), 5_000);

function startRegulatoryExport(): void {
  const endpoint = process.env.MINIO_ENDPOINT;
  const accessKey = process.env.MINIO_ROOT_USER;
  const secretKey = process.env.MINIO_ROOT_PASSWORD;
  if (!endpoint || !accessKey || !secretKey) return;
  const store = createS3Client({
    endpoint,
    accessKey,
    secretKey,
    bucket: process.env.REGULATORY_BUCKET ?? "regulatory-records",
  });
  const run = async (): Promise<void> => {
    try {
      const written = await exportMissingDays({
        store,
        fetchRecords: (from, to) => regulatoryEventsBetween(auditPool, from, to),
      });
      if (written.length > 0) logger.info("Exported regulatory records", { keys: written });
    } catch (err) {
      logger.warn("Regulatory export failed", { err: err as Error });
    }
  };
  setTimeout(() => void run(), 60_000);
  setInterval(() => void run(), 6 * 60 * 60 * 1_000);
}

startRegulatoryExport();

const obsProducer = await createProducer("journal-obs").catch(() => null);

// Per-instance consumer group IDs, avoids Kafka backlog replay on fresh DB
let journalRowCount = 0;
{
  const client = await journalPool.connect().catch(() => null);
  if (client) {
    try {
      const { rows } = await client.queryArray("SELECT COUNT(*) FROM journal.events");
      journalRowCount = Number(rows[0]?.[0] ?? 0);
    } catch {
      /* fresh DB */
    } finally {
      client.release();
    }
  }
}
// Fresh-DB case uses a timestamped group so we start consuming from
// the broker's earliest retained offset (Kafka semantics: a new group
// with auto.offset.reset=earliest starts at the head of every partition;
// a resumed group starts at last commit). Once the table has rows, we
// flip to the stable "journal-group" / "journal-market" names so
// restarts don't orphan groups on every boot and trip the
// RedpandaConsumerLagSustained alert. The fresh case is rare, only
// happens on a Postgres volume wipe, so a single orphan-per-reset is
// acceptable noise.
const journalGroupId =
  journalRowCount === 0 ? `journal-fresh-${Date.now().toString(36)}` : "journal-group";
const marketGroupId =
  journalRowCount === 0 ? `journal-market-fresh-${Date.now().toString(36)}` : "journal-market";
logger.info(`Consumer groups: ${journalGroupId}, ${marketGroupId} (${journalRowCount} rows)`);

createConsumer(journalGroupId, CONSUME_TOPICS, undefined, {
  handlerTimeoutMs: 10_000,
  requireHandlerSuccess: true,
}).then((consumer) => {
  consumer.onMessage((topic, value) => ingest(topic, value as Record<string, unknown>));
  logger.info(`Subscribed to: ${CONSUME_TOPICS.join(", ")}`);
});

const AUDIT_WRITE_ATTEMPTS = 3;

async function persistAudit(topic: string, value: unknown): Promise<void> {
  const event = toAuditEvent(topic, value);
  if (!event) {
    logger.warn("Dropped malformed audit event", { topic });
    return;
  }
  for (let attempt = 1; attempt <= AUDIT_WRITE_ATTEMPTS; attempt++) {
    try {
      await appendAudit(auditPool, event);
      return;
    } catch (err) {
      if (attempt === AUDIT_WRITE_ATTEMPTS) {
        logger.error("Failed to persist audit event", { topic, action: event.action, err });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
}

createConsumer("journal-audit", [...AUDIT_TOPICS])
  .then((consumer) => {
    consumer.onMessage((topic, value) => persistAudit(topic, value));
    logger.info(`Subscribed to: ${AUDIT_TOPICS.join(", ")}`);
  })
  .catch((err) => logger.warn("Audit consumer unavailable", { err }));

createConsumer(marketGroupId, ["market.ticks"]).then((consumer) => {
  consumer.onMessage((_topic, value) =>
    ingestTick(
      value as {
        prices?: Record<string, number>;
        volumes?: Record<string, number>;
      }
    )
  );
  logger.info(`Subscribed to: market.ticks`);
});

function rowToEntry(row: unknown[]) {
  const [
    id,
    event_id,
    event_type,
    ts,
    user_id,
    algo,
    instrument,
    side,
    order_id,
    child_id,
    quantity,
    limit_price,
    fill_price,
    filled_qty,
    market_price,
    market_impact_bps,
    algo_params,
    raw,
  ] = row;
  const rawParsed =
    raw !== null
      ? raw
      : event_type === "orders.child"
        ? {
            childId: child_id,
            parentOrderId: order_id,
            algo,
            asset: instrument,
            side,
            quantity,
            limitPrice: limit_price,
            marketPrice: market_price,
            ts,
          }
        : event_type === "orders.filled"
          ? {
              childId: child_id,
              parentOrderId: order_id,
              asset: instrument,
              side,
              filledQty: filled_qty,
              avgFillPrice: fill_price,
              marketImpactBps: market_impact_bps,
              ts,
            }
          : null;
  return {
    id: typeof id === "bigint" ? Number(id) : id,
    event_id,
    event_type,
    ts: ts instanceof Date ? ts.getTime() : ts,
    user_id,
    algo,
    instrument,
    side,
    order_id,
    child_id,
    quantity,
    limit_price,
    fill_price,
    filled_qty,
    market_price,
    market_impact_bps,
    algo_params,
    raw: rawParsed,
  };
}

async function loadDataDepth() {
  const client = await journalPool.connect();
  try {
    const { rows } = await client.queryArray(
      `SELECT instrument,
              COUNT(*)::int AS candle_count,
              MIN(time) AS earliest,
              MAX(time) AS latest
       FROM journal.candles
       WHERE interval = '1m'
       GROUP BY instrument
       ORDER BY instrument`
    );
    const now = Date.now();
    const symbols = rows.map(([instrument, count, earliest, latest]) => {
      const earliestMs = earliest instanceof Date ? earliest.getTime() : Number(earliest);
      const latestMs = latest instanceof Date ? latest.getTime() : Number(latest);
      const spanDays = (latestMs - earliestMs) / 86_400_000;
      return {
        instrument,
        candleCount: count,
        earliestMs,
        latestMs,
        spanDays: Math.round(spanDays * 10) / 10,
      };
    });
    const totalSymbols = symbols.length;
    const avgDays =
      totalSymbols > 0
        ? Math.round((symbols.reduce((s, r) => s + r.spanDays, 0) / totalSymbols) * 10) / 10
        : 0;
    const minDays = totalSymbols > 0 ? Math.min(...symbols.map((r) => r.spanDays)) : 0;
    return { totalSymbols, avgDays, minDays, queriedAt: now, symbols };
  } finally {
    client.release();
  }
}

const dataDepthCache = createSingleFlightCache(loadDataDepth, DATA_DEPTH_TTL_MS);

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return corsOptions();

  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return json({
      service: "journal",
      version: VERSION,
      status: "ok",
      retentionDays: RETENTION_DAYS,
      regulatoryRetentionYears: RETENTION.regulatoryYears,
      retentionDryRun: RETENTION_DRY_RUN,
    });
  }

  if (req.method === "GET" && path === "/metrics/latency") {
    const windowMs = Math.min(
      Math.max(Number(url.searchParams.get("windowMs") ?? 60_000), 1000),
      24 * 60 * 60 * 1000
    );
    return json(await computeLatencyMetrics(windowMs));
  }

  if (req.method === "GET" && path === "/audit") {
    const beforeSeq = Number(url.searchParams.get("beforeSeq"));
    const events = await listAudit(auditPool, {
      limit: Number(url.searchParams.get("limit") ?? 100),
      beforeSeq: Number.isFinite(beforeSeq) && beforeSeq > 0 ? beforeSeq : undefined,
      actorId: url.searchParams.get("actorId") ?? undefined,
      actions: url.searchParams
        .get("action")
        ?.split(",")
        .map((a) => a.trim())
        .filter((a) => a.length > 0),
    });
    return json(events);
  }

  if (req.method === "GET" && path === "/audit/verify") {
    const brokenSeq = await firstBrokenSeq(auditPool);
    return json({ ok: brokenSeq === null, brokenSeq });
  }

  if (req.method === "GET" && path === "/audit/head") {
    const atSeq = Number(url.searchParams.get("seq"));
    return json(
      await auditHead(auditPool, Number.isInteger(atSeq) && atSeq > 0 ? atSeq : undefined)
    );
  }

  if (req.method === "GET" && path === "/regulatory/verify") {
    const brokenSeq = await firstBrokenRegulatorySeq(auditPool);
    return json({ ok: brokenSeq === null, brokenSeq });
  }

  if (req.method === "GET" && path === "/reports/transactions") {
    const range = parseReportDate(url.searchParams.get("date"));
    if (!range) return json({ error: "date must be YYYY-MM-DD" }, 400);
    const format = url.searchParams.get("format") ?? "json";
    if (format !== "json" && format !== "csv")
      return json({ error: "format must be json or csv" }, 400);
    const records = await regulatoryEventsBetween(auditPool, range.fromMs, range.toMs);
    const fills = records.filter((r) => r.eventType === "orders.filled");
    const orderIds = [...new Set(fills.map((r) => r.orderId).filter((id): id is string => !!id))];
    const reports = buildTransactionReports(
      fills,
      await regulatorySubmissions(auditPool, orderIds)
    );
    if (format === "csv") {
      return new Response(toCsv(reports), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="transactions-${url.searchParams.get("date")}.csv"`,
          ...CORS_HEADERS,
        },
      });
    }
    return json({
      date: url.searchParams.get("date"),
      count: reports.length,
      unsupportedFields: UNSUPPORTED_FIELDS,
      reports,
    });
  }

  if (req.method === "GET" && path === "/regulatory/head") {
    return json({ head: await regulatoryHead(auditPool) });
  }

  if (req.method === "GET" && path === "/data-depth") {
    return json(await dataDepthCache.get());
  }

  if (req.method === "GET" && path.startsWith("/candles")) return serveCandles(path, url);

  if (req.method === "GET" && path === "/journal") {
    const from = new Date(Number(url.searchParams.get("from") ?? 0));
    const to = new Date(Number(url.searchParams.get("to") ?? Date.now()));
    const userId = url.searchParams.get("userId");
    const instrument = url.searchParams.get("instrument");
    const orderId = url.searchParams.get("orderId");
    const algo = url.searchParams.get("algo");
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 100), 1000);
    const offset = Number(url.searchParams.get("offset") ?? 0);

    const conditions = ["ts >= $1 AND ts <= $2"];
    const params: unknown[] = [from, to];
    let p = 3;
    if (userId) {
      conditions.push(`user_id = $${p++}`);
      params.push(userId);
    }
    if (instrument) {
      conditions.push(`instrument = $${p++}`);
      params.push(instrument);
    }
    if (orderId) {
      conditions.push(`order_id = $${p++}`);
      params.push(orderId);
    }
    if (algo) {
      conditions.push(`algo = $${p++}`);
      params.push(algo);
    }

    const scope = eventScope(viewerFromHeaders(req.headers), p);
    conditions.push(scope.clause);
    params.push(...scope.values);
    p += scope.values.length;

    const where = conditions.join(" AND ");
    const client = await journalPool.connect();
    try {
      const { rows } = await client.queryArray(
        `SELECT id, event_id, event_type, ts, user_id, algo, instrument, side, order_id, child_id,
                quantity, limit_price, fill_price, filled_qty, market_price, market_impact_bps, algo_params, raw
         FROM journal.events WHERE ${where} ORDER BY ts DESC LIMIT $${p} OFFSET $${p + 1}`,
        [...params, limit, offset]
      );
      const { rows: countRows } = await client.queryArray(
        `SELECT reltuples::bigint FROM pg_class WHERE relname = 'events'`
      );
      const estimatedTotal = Math.max(Number(countRows[0]?.[0] ?? 0), rows.length);
      return json({
        total: estimatedTotal,
        limit,
        offset,
        entries: rows.map(rowToEntry),
      });
    } finally {
      client.release();
    }
  }

  const progressMatch = path.match(/^\/journal\/order\/([^/]+)\/progress$/);
  if (req.method === "GET" && progressMatch) {
    const orderId = decodeOrderId(progressMatch[1]);
    if (orderId === null) return jsonError("invalid order id");
    const scope = eventScope(viewerFromHeaders(req.headers), 2);
    const client = await journalPool.connect();
    try {
      const { rows } = await client.queryArray(
        `SELECT child_id, filled_qty, fill_price, event_type, side
         FROM journal.events
         WHERE order_id = $1 AND event_type IN ('orders.filled', 'orders.child.done')
           AND ${scope.clause}`,
        [orderId, ...scope.values]
      );
      return json(
        summariseFills(
          orderId,
          rows.filter((r) => r[3] === "orders.filled"),
          rows.filter((r) => r[3] === "orders.child.done")
        )
      );
    } finally {
      client.release();
    }
  }

  const orderMatch = path.match(/^\/journal\/order\/([^/]+)$/);
  if (req.method === "GET" && orderMatch) {
    const scope = eventScope(viewerFromHeaders(req.headers), 2);
    const client = await journalPool.connect();
    try {
      const { rows } = await client.queryArray(
        `SELECT id, event_id, event_type, ts, user_id, algo, instrument, side, order_id, child_id,
                quantity, limit_price, fill_price, filled_qty, market_price, market_impact_bps, algo_params, raw
         FROM journal.events WHERE order_id = $1 AND ${scope.clause} ORDER BY ts ASC`,
        [orderMatch[1], ...scope.values]
      );
      return json({ orderId: orderMatch[1], entries: rows.map(rowToEntry) });
    } finally {
      client.release();
    }
  }

  if (req.method === "GET" && path === "/orders") {
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 200), 500);
    const lookbackMsParam = Number(url.searchParams.get("lookbackMs"));
    const lookbackMs =
      Number.isFinite(lookbackMsParam) && lookbackMsParam > 0
        ? Math.min(lookbackMsParam, RETENTION_MS)
        : RETENTION_MS;
    const userIdFilter = url.searchParams.get("userId");
    const allOrders = visibleOrders(
      await reconstructOrders(lookbackMs),
      viewerFromHeaders(req.headers)
    );
    const filtered = userIdFilter
      ? allOrders.filter((o) => (o as { userId?: string }).userId === userIdFilter)
      : allOrders;
    return json(filtered.slice(0, limit));
  }

  if (req.method === "POST" && path === "/grid/query") {
    let body: GridQueryRequest;
    try {
      body = (await req.json()) as GridQueryRequest;
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }

    const { gridId, filterExpr, sortField, sortDir, offset = 0, limit = 200 } = body;
    if (!gridId || !filterExpr) {
      return json({ error: "gridId and filterExpr are required" }, 400);
    }

    const { summary, pivot } = body;
    if (
      pivot &&
      (!isPivotField(pivot.rowField) ||
        (pivot.columnField !== null && !isPivotField(pivot.columnField)))
    ) {
      return json({ error: "unknown pivot field" }, 400);
    }

    const safeLimit = Math.min(Number(limit) || 200, 500);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const allOrders = visibleOrders(await reconstructOrders(), viewerFromHeaders(req.headers));
    const dataset: Record<string, unknown>[] =
      gridId === "executions"
        ? allOrders.flatMap((o) =>
            (o.children as Record<string, unknown>[]).map((c) => ({
              ...c,
              parentId: o.id,
              asset: o.asset,
              strategy: o.strategy,
              userId: o.userId,
            }))
          )
        : allOrders;

    const t0 = performance.now();
    const filtered = applyExprGroup(dataset, filterExpr);
    const sorted = applySort(filtered, sortField ?? null, sortDir ?? null);
    const total = sorted.length;
    const rows = sorted.slice(safeOffset, safeOffset + safeLimit);
    const isOrders = gridId === "orderBlotter";
    const totals = {
      ...(isOrders && summary ? { summary: summariseOrders(filtered) } : {}),
      ...(isOrders && pivot ? { pivot: pivotOrders(filtered, pivot) } : {}),
    };
    const evalMs = Number((performance.now() - t0).toFixed(3));

    obsProducer
      ?.send("grid.query", {
        gridId,
        total,
        evalMs,
        userId: viewerIdOf(req.headers),
        ts: Date.now(),
      })
      .catch(() => {});

    const response: GridQueryResponse = { rows, total, evalMs, ...totals };
    return json(response);
  }

  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
}

const GRID_LOOKBACK_MS = 24 * 60 * 60 * 1_000;
const CACHE_TTL_MS = 300;
let _ordersCache: {
  ts: number;
  lookbackMs: number;
  rows: Record<string, unknown>[];
} | null = null;

async function reconstructOrders(
  lookbackMs = GRID_LOOKBACK_MS
): Promise<Record<string, unknown>[]> {
  const now = Date.now();
  if (
    _ordersCache &&
    _ordersCache.lookbackMs === lookbackMs &&
    now - _ordersCache.ts < CACHE_TTL_MS
  ) {
    return _ordersCache.rows;
  }
  const rows = await _reconstructOrders(lookbackMs);
  _ordersCache = { ts: now, lookbackMs, rows };
  return rows;
}

async function _reconstructOrders(lookbackMs: number): Promise<Record<string, unknown>[]> {
  const since = new Date(Date.now() - lookbackMs);
  const client = await journalPool.connect();
  try {
    const { rows: structureRows } = await client.queryArray(
      `SELECT order_id, event_type, ts, instrument, side, quantity, limit_price,
              algo, user_id, algo_params, raw
       FROM journal.events
       WHERE order_id IS NOT NULL AND ts >= $1
         AND event_type IN ('orders.submitted','orders.routed','orders.expired','orders.rejected')
       ORDER BY ts ASC`,
      [since]
    );

    const { rows: activityRows } = await client.queryArray(
      `SELECT order_id, event_type, ts, side, quantity, limit_price, filled_qty, child_id, fill_price,
              raw->>'expiresAt', raw->>'reason'
       FROM journal.events
       WHERE order_id IS NOT NULL AND ts >= $1
         AND event_type IN ('orders.child','orders.filled','orders.child.done')
       ORDER BY ts ASC`,
      [since]
    );

    return reconstructOrdersFromRows(structureRows, activityRows);
  } finally {
    client.release();
  }
}

serveFetch({ port: PORT }, handle);
