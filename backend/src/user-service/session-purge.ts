import { logger } from "#veta/logger";

// Expired sessions are never reused, so they are deleted in small batches. Each batch is its own
// statement so locks stay short, and `idx_sessions_expires_at` finds the rows. See #1573.
export const PURGE_BATCH_SQL =
  "DELETE FROM users.sessions WHERE token IN " +
  "(SELECT token FROM users.sessions WHERE expires_at < now() LIMIT $1)";

// A guest has no credentials, so once its last session is gone it can never sign in again (#1574).
// Its child rows go in the same statement: their foreign keys have no ON DELETE action and are
// checked at the end of the statement. Orders, fills and audit rows keep the id as plain text.
export const GUEST_PURGE_BATCH_SQL =
  "WITH doomed AS (SELECT id FROM users.users u WHERE u.role = 'guest' AND NOT EXISTS " +
  "(SELECT 1 FROM users.sessions s WHERE s.user_id = u.id) LIMIT $1), " +
  "limits AS (DELETE FROM users.trading_limits WHERE user_id IN (SELECT id FROM doomed)), " +
  "prefs AS (DELETE FROM users.user_preferences WHERE user_id IN (SELECT id FROM doomed)), " +
  "alerts AS (DELETE FROM users.user_alerts WHERE user_id IN (SELECT id FROM doomed)), " +
  "shared AS (DELETE FROM users.shared_workspaces WHERE owner_id IN (SELECT id FROM doomed)) " +
  "DELETE FROM users.users WHERE id IN (SELECT id FROM doomed)";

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

async function deleteBatch(
  connect: PurgeDeps["connect"],
  sql: string,
  batchSize: number
): Promise<number> {
  const client = await connect();
  try {
    const { rowCount } = await client.queryArray(sql, [batchSize]);
    return rowCount ?? 0;
  } finally {
    client.release();
  }
}

async function purgeInBatches(sql: string, deps: PurgeDeps): Promise<number> {
  const { batchSize = PURGE_BATCH_SIZE, pauseMs = PURGE_PAUSE_MS, sleep = defaultSleep } = deps;
  let total = 0;
  for (;;) {
    const deleted = await deleteBatch(deps.connect, sql, batchSize);
    total += deleted;
    if (deleted < batchSize) return total;
    await sleep(pauseMs);
  }
}

/** Deletes expired sessions batch by batch until a batch comes back short. Returns the total. */
export function purgeExpiredSessions(deps: PurgeDeps): Promise<number> {
  return purgeInBatches(PURGE_BATCH_SQL, deps);
}

/** Deletes guest users that no longer have any session, with their own rows. Returns the total. */
export function purgeAbandonedGuests(deps: PurgeDeps): Promise<number> {
  return purgeInBatches(GUEST_PURGE_BATCH_SQL, deps);
}

async function runLogged(event: string, purge: () => Promise<number>): Promise<void> {
  try {
    logger.info(event, { deleted: await purge() });
  } catch (err) {
    logger.warn(`${event} failed`, { err });
  }
}

/** Purges expired sessions, then the guests they leave behind, logging each; never throws. */
export async function runSessionPurge(deps: PurgeDeps): Promise<void> {
  await runLogged("session.purge", () => purgeExpiredSessions(deps));
  await runLogged("guest.purge", () => purgeAbandonedGuests(deps));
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
