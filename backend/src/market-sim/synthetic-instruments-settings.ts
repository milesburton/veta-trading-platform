import { z } from "zod";
import { logger } from "#veta/logger";

const SETTINGS_KEY = "synthetic_instruments_enabled";
const LOG = { component: "synthetic-instruments-settings" };

export const syntheticInstrumentsUpdateSchema = z.object({
  enabled: z.boolean(),
  updatedBy: z.string().min(1).optional(),
});

export type SyntheticInstrumentsUpdate = z.infer<typeof syntheticInstrumentsUpdateSchema>;

interface QueryClient {
  queryObject<T>(query: string, args?: unknown[]): Promise<{ rows: T[] }>;
  release(): void;
}

export interface SettingsPool {
  connect(): Promise<QueryClient>;
}

export interface SyntheticInstrumentsSettingsStore {
  load(defaultEnabled: boolean): Promise<boolean | null>;
  save(enabled: boolean, updatedBy: string): Promise<void>;
}

export function createSyntheticInstrumentsSettingsStore(
  pool: SettingsPool
): SyntheticInstrumentsSettingsStore {
  return {
    async load(defaultEnabled) {
      try {
        const client = await pool.connect();
        try {
          const res = await client.queryObject<{ value: unknown }>(
            `SELECT value FROM market_sim.settings WHERE key = $1`,
            [SETTINGS_KEY]
          );
          if (res.rows.length === 0) return null;
          const parsed = z.object({ enabled: z.boolean() }).safeParse(res.rows[0].value);
          if (!parsed.success) {
            logger.warn("ignoring malformed stored synthetic instruments setting", LOG);
            return null;
          }
          return parsed.data.enabled;
        } finally {
          client.release();
        }
      } catch (err) {
        logger.warn("synthetic instruments setting load failed; using default", {
          ...LOG,
          err: err as Error,
        });
        return null;
      }
    },
    async save(enabled, updatedBy) {
      const client = await pool.connect();
      try {
        await client.queryObject(
          `INSERT INTO market_sim.settings (key, value, updated_by, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (key) DO UPDATE
             SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [SETTINGS_KEY, JSON.stringify({ enabled }), updatedBy]
        );
      } finally {
        client.release();
      }
    },
  };
}
