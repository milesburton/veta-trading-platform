import { logger } from "#veta/logger";

// Expired sessions are never reused, so they are deleted in small batches. Each batch is its own
// statement so locks stay short, and `idx_sessions_expires_at` finds the rows. See #1573.
export const PURGE_BATCH_SQL =
  "DELETE FROM users.sessions WHERE token IN " +
  "(SELECT token FROM users.sessions WHERE expires_at < now() LIMIT $1)";

const PURGE_BATCH_SIZE = 5_000;
const PURGE_PAUSE_MS = 200;
const PURGE_INTERVAL_MS = 60 * 60_000;

interface PurgeClient {
  queryArray(sql: string, args?: unknown[]): Promise<{ rowCount: number | null }>;
  release(): void;
}

export interface PurgeDeps {
  connect: () => Promise<PurgeClient>;
  sleep?: (ms: number) => Promise<void>;
  batchSize?: number;
  pauseMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function deleteBatch(connect: PurgeDeps["connect"], batchSize: number): Promise<number> {
  const client = await connect();
  try {
    const { rowCount } = await client.queryArray(PURGE_BATCH_SQL, [batchSize]);
    return rowCount ?? 0;
  } finally {
    client.release();
  }
}

/** Deletes expired sessions batch by batch until a batch comes back short. Returns the total. */
export async function purgeExpiredSessions(deps: PurgeDeps): Promise<number> {
  const { batchSize = PURGE_BATCH_SIZE, pauseMs = PURGE_PAUSE_MS, sleep = defaultSleep } = deps;
  let total = 0;
  for (;;) {
    const deleted = await deleteBatch(deps.connect, batchSize);
    total += deleted;
    if (deleted < batchSize) return total;
    await sleep(pauseMs);
  }
}

/** Runs one purge and logs the outcome; never throws, so the timer keeps going. */
export async function runSessionPurge(deps: PurgeDeps): Promise<void> {
  try {
    const deleted = await purgeExpiredSessions(deps);
    logger.info("session.purge", { deleted });
  } catch (err) {
    logger.warn("session.purge failed", { err });
  }
}

/** Purges now and then on every interval. A run still in progress makes the next one skip. */
export function startSessionPurge(
  deps: PurgeDeps,
  intervalMs: number = PURGE_INTERVAL_MS
): () => void {
  let running: Promise<void> | null = null;
  const tick = () => {
    if (running) return;
    running = runSessionPurge(deps).finally(() => {
      running = null;
    });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
