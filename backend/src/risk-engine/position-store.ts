import { riskPool } from "#veta/db";
import { logger } from "#veta/logger";
import { type PositionSnapshot, SnapshotSchema } from "./position-snapshot.ts";

const LOG = { component: "risk-position-store" };
const CONNECT_TIMEOUT_MS = 5_000;

function connect() {
  return Promise.race([
    riskPool.connect(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("risk db connect timed out")), CONNECT_TIMEOUT_MS)
    ),
  ]);
}

export type LoadResult = { ok: true; snapshot: PositionSnapshot | null } | { ok: false };

// ok:false means the database could not be read; the caller must not save
// over a snapshot it never saw.
export async function loadPositionSnapshot(): Promise<LoadResult> {
  try {
    const client = await connect();
    try {
      const res = await client.queryObject<{ snapshot: unknown }>(
        "SELECT snapshot FROM risk.position_snapshot WHERE id = 1"
      );
      if (res.rows.length === 0) return { ok: true, snapshot: null };
      const parsed = SnapshotSchema.safeParse(res.rows[0].snapshot);
      if (!parsed.success) {
        logger.warn("ignoring malformed position snapshot", LOG);
        return { ok: true, snapshot: null };
      }
      return { ok: true, snapshot: parsed.data };
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error("position snapshot load failed", { ...LOG, err: err as Error });
    return { ok: false };
  }
}

export async function savePositionSnapshot(snapshot: PositionSnapshot): Promise<boolean> {
  try {
    const client = await connect();
    try {
      await client.queryObject(
        `INSERT INTO risk.position_snapshot (id, snapshot, saved_at)
         VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET snapshot = EXCLUDED.snapshot, saved_at = now()`,
        [JSON.stringify(snapshot)]
      );
      return true;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.warn("position snapshot save failed", { ...LOG, err: err as Error });
    return false;
  }
}
