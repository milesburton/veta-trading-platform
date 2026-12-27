// Gives journal rows written before migration 0047 their desk and visibility mask (ADR 0022).
// Each batch takes the row's own desk, else its order's desk; rows with neither stay at 0,
// visible to owner, admin and compliance only, as new rows are. Safe to rerun.

export const BACKFILL_SQL = `
WITH batch AS (
  SELECT id, order_id, NULLIF(raw->>'desk', '') AS own
  FROM journal.events
  WHERE id > $1 AND id <= $2 AND visible_to = 0
  ORDER BY id
  LIMIT $3
), resolved AS (
  SELECT b.id, COALESCE(b.own, (
    SELECT NULLIF(p.raw->>'desk', '')
    FROM journal.events p
    WHERE p.order_id = b.order_id
      AND p.event_type IN ('orders.new', 'orders.submitted')
      AND p.raw ? 'desk'
    LIMIT 1
  )) AS desk
  FROM batch b
), updated AS (
  UPDATE journal.events e
  SET desk = r.desk, visible_to = users.desk_mask(r.desk)
  FROM resolved r
  WHERE e.id = r.id AND users.desk_mask(r.desk) <> 0
  RETURNING e.id
)
SELECT (SELECT max(id) FROM batch), (SELECT count(*) FROM updated)`;

export interface BatchResult {
  /** The last row id the batch looked at, or null when nothing was left. */
  lastId: number | null;
  updated: number;
}

export type BatchRunner = (afterId: number, upToId: number, limit: number) => Promise<BatchResult>;

export interface BackfillOptions {
  batchSize?: number;
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Walks rows up to `upToId` in id order, a batch at a time; returns how many it updated. */
export async function backfillMasks(
  runBatch: BatchRunner,
  upToId: number,
  { batchSize = 5_000, pauseMs = 200, sleep = wait }: BackfillOptions = {}
): Promise<number> {
  let afterId = 0;
  let total = 0;
  for (;;) {
    const { lastId, updated } = await runBatch(afterId, upToId, batchSize);
    total += updated;
    if (lastId === null) return total;
    afterId = lastId;
    await sleep(pauseMs);
  }
}

const idOrNull = (value: unknown): number | null => (value == null ? null : Number(value));

/** Reads the batch query's single row: the last id looked at and the rows updated. */
export const toBatchResult = ([lastId, updated]: readonly unknown[] = []): BatchResult => ({
  lastId: idOrNull(lastId),
  updated: Number(updated ?? 0),
});
