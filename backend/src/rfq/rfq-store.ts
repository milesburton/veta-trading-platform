import type { Pool } from "#veta/db";

export interface RfqStoreOps<T> {
  get(id: string): Promise<T | undefined>;
  set(id: string, record: T): Promise<void>;
  delete(id: string): Promise<void>;
  values(): Promise<T[]>;
  size(): Promise<number>;
}

export function createPgRfqStore<T>(pool: Pool, table: string, key = "rfq_id"): RfqStoreOps<T> {
  return {
    async get(id) {
      const client = await pool.connect();
      try {
        const result = await client.queryObject<{ data: T }>(
          `SELECT data FROM ${table} WHERE ${key} = $1`,
          [id]
        );
        return result.rows[0]?.data;
      } finally {
        client.release();
      }
    },

    async set(id, record) {
      const client = await pool.connect();
      try {
        const state = (record as Record<string, unknown>).state as string;
        await client.queryObject(
          `INSERT INTO ${table} (${key}, state, data, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (${key}) DO UPDATE
             SET state = EXCLUDED.state,
                 data  = EXCLUDED.data,
                 updated_at = now()`,
          [id, state, JSON.stringify(record)]
        );
      } finally {
        client.release();
      }
    },

    async delete(id) {
      const client = await pool.connect();
      try {
        await client.queryObject(`DELETE FROM ${table} WHERE ${key} = $1`, [id]);
      } finally {
        client.release();
      }
    },

    async values() {
      const client = await pool.connect();
      try {
        const result = await client.queryObject<{ data: T }>(
          `SELECT data FROM ${table} ORDER BY created_at DESC`
        );
        return result.rows.map((r) => r.data);
      } finally {
        client.release();
      }
    },

    async size() {
      const client = await pool.connect();
      try {
        const result = await client.queryObject<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM ${table}`
        );
        return Number(result.rows[0]?.count ?? 0);
      } finally {
        client.release();
      }
    },
  };
}

export function createInMemoryRfqStore<T>(): RfqStoreOps<T> & {
  innerMap: Map<string, T>;
} {
  const map = new Map<string, T>();
  return {
    innerMap: map,
    async get(id) {
      return map.get(id);
    },
    async set(id, record) {
      map.set(id, record);
    },
    async delete(id) {
      map.delete(id);
    },
    async values() {
      return [...map.values()];
    },
    async size() {
      return map.size;
    },
  };
}
