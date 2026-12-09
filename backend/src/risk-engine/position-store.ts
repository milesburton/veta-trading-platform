import { riskPool } from "#veta/db";
import { logger } from "#veta/logger";
import { type PositionSnapshot, SnapshotSchema } from "./position-snapshot.ts";

const LOG = { component: "risk-position-store" };

export async function loadPositionSnapshot(): Promise<PositionSnapshot | null> {
  try {
    const client = await riskPool.connect();
    try {
      const res = await client.queryObject<{ snapshot: unknown }>(
        "SELECT snapshot FROM risk.position_snapshot WHERE id = 1"
      );
      if (res.rows.length === 0) return null;
      const parsed = SnapshotSchema.safeParse(res.rows[0].snapshot);
      if (!parsed.success) {
        logger.warn("ignoring malformed position snapshot", LOG);
        return null;
      }
      return parsed.data;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error("position snapshot load failed; starting flat", { ...LOG, err: err as Error });
    return null;
  }
}

export async function savePositionSnapshot(snapshot: PositionSnapshot): Promise<void> {
  try {
    const client = await riskPool.connect();
    try {
      await client.queryObject(
        `INSERT INTO risk.position_snapshot (id, snapshot, saved_at)
         VALUES (1, $1, now())
         ON CONFLICT (id) DO UPDATE SET snapshot = EXCLUDED.snapshot, saved_at = now()`,
        [JSON.stringify(snapshot)]
      );
    } finally {
      client.release();
    }
  } catch (err) {
    logger.warn("position snapshot save failed", { ...LOG, err: err as Error });
  }
}
