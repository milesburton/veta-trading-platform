import { journalPool } from "#veta/db";
import { json } from "#veta/http";
import { logger } from "#veta/logger";

const TICKS_PER_MINUTE = 240;
const MAX_CANDLES = 120;

const INTERVALS: { key: "1m" | "5m"; ms: number }[] = [
  { key: "1m", ms: 60_000 },
  { key: "5m", ms: 300_000 },
];

function bucketStart(ts: number, intervalMs: number): number {
  return Math.floor(ts / intervalMs) * intervalMs;
}

let lastPruneTs = 0;
let pruning = false;

async function maybePruneCandles(now: number): Promise<void> {
  if (pruning || now - lastPruneTs < 60_000) return;
  lastPruneTs = now;
  pruning = true;
  try {
    const client = await journalPool.connect();
    try {
      for (const { key } of INTERVALS) {
        await client.queryArray(
          `DELETE FROM journal.candles
           WHERE (interval, instrument, time) IN (
             SELECT interval, instrument, time FROM (
               SELECT interval, instrument, time,
                      ROW_NUMBER() OVER (PARTITION BY instrument ORDER BY time DESC) AS rn
               FROM journal.candles WHERE interval = $1
             ) ranked WHERE rn > $2
           )`,
          [key, MAX_CANDLES]
        );
      }
    } finally {
      client.release();
    }
  } finally {
    pruning = false;
  }
}

export async function ingestTick(msg: {
  prices?: Record<string, number>;
  volumes?: Record<string, number>;
}): Promise<void> {
  if (!msg.prices) return;
  const ts = Date.now();
  const volumes = msg.volumes ?? {};
  const entries = Object.entries(msg.prices);
  if (entries.length === 0) return;

  const instruments = entries.map(([sym]) => sym);
  const prices = entries.map(([, p]) => p);
  const vols = entries.map(([sym]) => (volumes[sym] ?? 0) / TICKS_PER_MINUTE);

  const client = await journalPool.connect();
  try {
    await client.queryArray("BEGIN");
    for (const { key, ms } of INTERVALS) {
      const bucket = new Date(bucketStart(ts, ms));
      await client.queryArray(
        `INSERT INTO journal.candles (instrument, interval, time, open, high, low, close, volume)
         SELECT unnest($1::text[]), $2, $3,
                unnest($4::numeric[]), unnest($4::numeric[]),
                unnest($4::numeric[]), unnest($4::numeric[]),
                unnest($5::numeric[])
         ON CONFLICT (instrument, interval, time) DO UPDATE SET
           high   = GREATEST(journal.candles.high,  EXCLUDED.high),
           low    = LEAST(journal.candles.low,    EXCLUDED.low),
           close  = EXCLUDED.close,
           volume = journal.candles.volume + EXCLUDED.volume`,
        [instruments, key, bucket, prices, vols]
      );
    }
    await client.queryArray("COMMIT");
  } catch (err) {
    await client.queryArray("ROLLBACK").catch(() => {});
    logger.warn("candle upsert failed", { err: err as Error });
  } finally {
    client.release();
  }
  maybePruneCandles(ts).catch(() => {});
}

export function candleFromRow([time, open, high, low, close, volume]: readonly unknown[]) {
  return {
    time: time instanceof Date ? time.getTime() : Number(time),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume ?? 0),
  };
}

/** The newest 1m close per instrument; candles are pruned to MAX_CANDLES each, so this is cheap. */
const LATEST_CLOSES_SQL = `SELECT DISTINCT ON (instrument) instrument, close
  FROM journal.candles WHERE interval = '1m' ORDER BY instrument, time DESC`;

const closesFromRows = (rows: readonly (readonly unknown[])[]): Record<string, number> =>
  Object.fromEntries(rows.map(([instrument, close]) => [String(instrument), Number(close)]));

const notFound = (): Promise<Response> => Promise.resolve(json({ error: "not found" }, 404));

async function query(
  sql: string,
  params: unknown[] = []
): Promise<readonly (readonly unknown[])[]> {
  const client = await journalPool.connect();
  try {
    return (await client.queryArray(sql, params)).rows;
  } finally {
    client.release();
  }
}

const latestCloses = async (): Promise<Response> =>
  json(closesFromRows(await query(LATEST_CLOSES_SQL)));

const CANDLE_INTERVALS = new Set(["1m", "5m"]);

function candleRequestError(instrument: string | null, interval: string): Response | null {
  if (!instrument) return json({ error: "instrument is required" }, 400);
  return CANDLE_INTERVALS.has(interval) ? null : json({ error: "interval must be 1m or 5m" }, 400);
}

async function candleHistory(url: URL): Promise<Response> {
  const instrument = url.searchParams.get("instrument");
  const interval = url.searchParams.get("interval") ?? "1m";
  const limit = Math.min(Number(url.searchParams.get("limit") ?? MAX_CANDLES), MAX_CANDLES);
  const invalid = candleRequestError(instrument, interval);
  if (invalid) return invalid;
  const rows = await query(
    `SELECT time, open, high, low, close, volume
     FROM journal.candles
     WHERE instrument = $1 AND interval = $2
     ORDER BY time DESC LIMIT $3`,
    [instrument, interval, limit]
  );
  return json([...rows].reverse().map(candleFromRow));
}

const CANDLE_ROUTES: Record<string, (url: URL) => Promise<Response>> = {
  "/candles": candleHistory,
  "/candles/latest": latestCloses,
};

/** GET /candles (one instrument's history) and GET /candles/latest (every latest close). */
export const serveCandles = (path: string, url: URL): Promise<Response> =>
  (CANDLE_ROUTES[path] ?? notFound)(url);
