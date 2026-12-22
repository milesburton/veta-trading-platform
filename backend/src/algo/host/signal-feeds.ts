import { z } from "zod";
import type { Candle, SignalStore } from "./signals.ts";

/**
 * Bus messages the algo host reads for its signal plugins, checked before they reach the store.
 * Only the fields the host uses are required; producers may send more.
 */
export const NewsEventSchema = z.object({
  tickers: z.array(z.string()),
  sentimentScore: z.number(),
  publishedAt: z.number(),
});

export const MarketAdapterEventSchema = z.object({
  id: z.string(),
  ticker: z.string().optional(),
  scheduledAt: z.number(),
  impact: z.enum(["high", "medium", "low"]),
});

export type NewsEventMessage = z.infer<typeof NewsEventSchema>;
export type AdapterEventMessage = z.infer<typeof MarketAdapterEventSchema>;

export const recordNewsEvent = (store: SignalStore, event: NewsEventMessage): void =>
  store.recordNews(event.tickers, event.sentimentScore, event.publishedAt);

/** Macro events carry no ticker and apply to no single order, so they are ignored. */
export const recordAdapterEvent = (store: SignalStore, event: AdapterEventMessage): void => {
  if (!event.ticker) return;
  store.recordEvent(event.ticker, {
    id: event.id,
    scheduledAt: event.scheduledAt,
    impact: event.impact,
  });
};

const CandlesSchema = z.array(
  z.object({ time: z.number(), close: z.number(), volume: z.number() })
);

/** The journal's most recent one-minute candles for `asset`, oldest first; [] if unavailable. */
export function createCandleReader(
  baseUrl: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 3_000
): (asset: string, limit: number) => Promise<readonly Candle[]> {
  return async (asset, limit) => {
    try {
      const res = await fetchFn(
        `${baseUrl}/candles?instrument=${encodeURIComponent(asset)}&interval=1m&limit=${limit}`,
        { signal: AbortSignal.timeout(timeoutMs) }
      );
      if (!res.ok) {
        await res.body?.cancel();
        return [];
      }
      const parsed = CandlesSchema.safeParse(await res.json());
      return parsed.success ? parsed.data : [];
    } catch {
      return [];
    }
  };
}
