import type { Pool } from "#veta/db";
import { z } from "zod";

const PricesSchema = z.record(z.string(), z.number());

export type DailyNotionalDecision =
  | { allowed: true; total: number }
  | { allowed: false; used: number; attempted: number };

export interface DailyNotionalLedger {
  reserve(
    userId: string,
    dayKey: string,
    notional: number,
    limit: number,
  ): Promise<DailyNotionalDecision>;
}

export function tradingDayKey(ts: number, timeZone = "America/New_York"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

export function createDailyNotionalLedger(): DailyNotionalLedger {
  const totals = new Map<string, { dayKey: string; total: number }>();

  return {
    async reserve(userId, dayKey, notional, limit) {
      const entry = totals.get(userId);
      const used = entry?.dayKey === dayKey ? entry.total : 0;
      if (used + notional > limit) return { allowed: false, used, attempted: notional };
      const total = used + notional;
      totals.set(userId, { dayKey, total });
      return { allowed: true, total };
    },
  };
}

export function orderReferencePrice(
  limitPrice: number | undefined,
  marketPrice: number | undefined,
): number | null {
  if (limitPrice !== undefined && limitPrice > 0) return limitPrice;
  if (marketPrice !== undefined && Number.isFinite(marketPrice) && marketPrice > 0) {
    return marketPrice;
  }
  return null;
}

const CONNECT_TIMEOUT_MS = 5_000;

export function createPgDailyNotionalLedger(pool: Pool): DailyNotionalLedger {
  function connect() {
    return Promise.race([
      pool.connect(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("oms db connect timed out")), CONNECT_TIMEOUT_MS),
      ),
    ]);
  }

  return {
    async reserve(userId, dayKey, notional, limit) {
      const client = await connect();
      try {
        // Atomic upsert: only increments if the new total stays within limit.
        // Returns the new total row when allowed, zero rows when the limit
        // would be breached.
        const upsert = await client.queryObject<{ total: string }>(
          `INSERT INTO oms.daily_notional (user_id, day_key, total)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, day_key) DO UPDATE
             SET total      = oms.daily_notional.total + $3,
                 updated_at = now()
             WHERE oms.daily_notional.total + $3 <= $4
           RETURNING total`,
          [userId, dayKey, notional, limit],
        );

        if (upsert.rows.length > 0) {
          return { allowed: true, total: Number(upsert.rows[0].total) };
        }

        // Limit breached — fetch current total so the caller can report it.
        const cur = await client.queryObject<{ total: string }>(
          `SELECT total FROM oms.daily_notional WHERE user_id = $1 AND day_key = $2`,
          [userId, dayKey],
        );
        const used = cur.rows.length > 0 ? Number(cur.rows[0].total) : 0;
        return { allowed: false, used, attempted: notional };
      } finally {
        client.release();
      }
    },
  };
}

export interface MarketPriceSource {
  priceFor(symbol: string): Promise<number | undefined>;
}

export function createMarketPriceSource(
  marketSimUrl: string,
  ttlMs = 2_000,
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
): MarketPriceSource {
  let snapshot: { prices: Record<string, number>; expiresAt: number } | null = null;

  return {
    async priceFor(symbol) {
      if (snapshot && snapshot.expiresAt > now()) return snapshot.prices[symbol];
      try {
        const res = await fetchFn(`${marketSimUrl}/prices`, {
          signal: AbortSignal.timeout(2_000),
        });
        if (!res.ok) return undefined;
        const parsed = PricesSchema.safeParse(await res.json());
        if (!parsed.success) return undefined;
        snapshot = { prices: parsed.data, expiresAt: now() + ttlMs };
        return parsed.data[symbol];
      } catch {
        return undefined;
      }
    },
  };
}
