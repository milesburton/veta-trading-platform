import type { MarketTick } from "#veta/market-client";

/**
 * Price history, news sentiment and scheduled events the algo host keeps for signal plugins
 * (ADR 0019, "Signals"). The store is the only stateful part; every statistic below is a pure
 * function of what it returns.
 */

export interface PricePoint {
  readonly ts: number;
  readonly price: number;
  /** Market volume rate at the sample, shares per market minute. */
  readonly volume: number;
  /** Simulated market minute at the sample, used to find the start of the session. */
  readonly minute: number;
}

export interface NewsPoint {
  readonly ts: number;
  /** Normalised sentiment, -1 (negative) to +1 (positive). */
  readonly score: number;
}

export type EventImpact = "high" | "medium" | "low";

export interface ScheduledEvent {
  readonly id: string;
  readonly scheduledAt: number;
  readonly impact: EventImpact;
}

export interface SignalContext {
  /** Sampled prices, oldest first. */
  readonly history: readonly PricePoint[];
  /** News about the symbol, oldest first. */
  readonly news: readonly NewsPoint[];
  /** Scheduled events for the symbol (earnings, dividends), in no particular order. */
  readonly events: readonly ScheduledEvent[];
}

export const EMPTY_SIGNALS: SignalContext = { history: [], news: [], events: [] };

/** Fewer samples than this and a statistic is not trusted. */
const MIN_SAMPLES = 6;

const MINUTE_MS = 60_000;

export const minutesMs = (minutes: number): number => minutes * MINUTE_MS;

/** Points no older than `ms` before `now`. */
const recent = <T extends { readonly ts: number }>(
  points: readonly T[],
  now: number,
  ms: number
): readonly T[] => points.filter((p) => p.ts >= now - ms && p.ts <= now);

/** A sample stands for at most this long, so a gap in the feed does not inflate it. */
const MAX_SAMPLE_WEIGHT_MS = 60_000;

/**
 * How long each sample stands for: until the next one, or until `now` for the newest. Live
 * samples (every few seconds) and seeded one-minute candles then count by time, not by number.
 */
export const sampleWeights = (points: readonly PricePoint[], now: number): readonly number[] =>
  points.map((p, i) =>
    Math.min(MAX_SAMPLE_WEIGHT_MS, Math.max(1, (points[i + 1]?.ts ?? now) - p.ts))
  );

const weightedMean = (values: readonly number[], weights: readonly number[]): number =>
  values.reduce((total, v, i) => total + v * weights[i], 0) /
  weights.reduce((total, w) => total + w, 0);

/**
 * How many standard deviations `price` sits from the time-weighted mean of the lookback;
 * null without enough samples or with no spread.
 */
export function zScore(
  history: readonly PricePoint[],
  now: number,
  lookbackMs: number,
  price: number
): number | null {
  const window = recent(history, now, lookbackMs);
  if (window.length < MIN_SAMPLES) return null;
  const prices = window.map((p) => p.price);
  const weights = sampleWeights(window, now);
  const average = weightedMean(prices, weights);
  const sd = Math.sqrt(
    weightedMean(
      prices.map((p) => (p - average) ** 2),
      weights
    )
  );
  return sd > 0 ? (price - average) / sd : null;
}

/** High and low of the lookback, leaving out the newest sample; null if too few samples. */
export function priceRange(
  history: readonly PricePoint[],
  now: number,
  lookbackMs: number
): { readonly high: number; readonly low: number } | null {
  const prices = recent(history, now, lookbackMs)
    .slice(0, -1)
    .map((p) => p.price);
  if (prices.length < MIN_SAMPLES) return null;
  return { high: Math.max(...prices), low: Math.min(...prices) };
}

/** Samples since the latest session started: the market minute only rises within a day. */
export function currentSession(history: readonly PricePoint[]): readonly PricePoint[] {
  const wrap = history.findLastIndex((p, i) => i > 0 && p.minute < history[i - 1].minute);
  return wrap < 0 ? history : history.slice(wrap);
}

/**
 * Volume-weighted average price of the current session: each sample's volume rate times the
 * time it stands for is the volume traded at its price. Null when no volume has traded.
 */
export function sessionVwap(history: readonly PricePoint[], now: number): number | null {
  const session = currentSession(history);
  if (session.length < MIN_SAMPLES) return null;
  const traded = sampleWeights(session, now).map((w, i) => w * session[i].volume);
  const volume = traded.reduce((total, v) => total + v, 0);
  if (volume <= 0) return null;
  return session.reduce((total, p, i) => total + p.price * traded[i], 0) / volume;
}

/** Latest market volume rate, shares per market minute; 0 when unknown. */
export const volumeRate = (history: readonly PricePoint[]): number => history.at(-1)?.volume ?? 0;

/**
 * Sentiment now: each story's score, halved every `halfLifeMs`, summed and clamped to -1..+1.
 * Several recent stories in one direction outweigh a single one; old news fades away.
 */
export function decayedSentiment(
  news: readonly NewsPoint[],
  now: number,
  halfLifeMs: number
): number {
  const total = news
    .filter((n) => n.ts <= now)
    .reduce((sum, n) => sum + n.score * 0.5 ** ((now - n.ts) / halfLifeMs), 0);
  return Math.max(-1, Math.min(1, total));
}

/** The scheduled event within `windowMs` either side of `now`, if any. */
export const eventWithin = (
  events: readonly ScheduledEvent[],
  now: number,
  windowMs: number
): ScheduledEvent | undefined => events.find((e) => Math.abs(e.scheduledAt - now) <= windowMs);

export interface Candle {
  /** Start of the one-minute bucket, ms since epoch. */
  readonly time: number;
  readonly close: number;
  /** Volume traded in the minute. */
  readonly volume: number;
}

const SESSION_MINUTES = 390;

/**
 * One-minute candles as samples at the end of each minute. Candles carry no market minute, so
 * it is counted back from the current one (one market minute is one real minute), wrapping at
 * the end of the simulated day.
 */
export function pointsFromCandles(
  candles: readonly Candle[],
  now: number,
  currentMinute: number
): readonly PricePoint[] {
  return candles
    .filter((c) => c.close > 0 && c.time + MINUTE_MS <= now)
    .toSorted((a, b) => a.time - b.time)
    .map((c) => {
      const ts = c.time + MINUTE_MS;
      const minutesAgo = Math.round((now - ts) / MINUTE_MS);
      return {
        ts,
        price: c.close,
        volume: Math.max(0, c.volume),
        minute:
          (((currentMinute - minutesAgo) % SESSION_MINUTES) + SESSION_MINUTES) % SESSION_MINUTES,
      };
    });
}

export interface SignalStoreOptions {
  /** How often a price is sampled per asset. */
  readonly sampleMs: number;
  /** How long samples, news and past events are kept. */
  readonly retainMs: number;
}

export interface SignalStore {
  recordTick(tick: Pick<MarketTick, "prices" | "volumes" | "marketMinute">, now: number): void;
  recordNews(tickers: readonly string[], score: number, ts: number): void;
  recordEvent(ticker: string, event: ScheduledEvent): void;
  /** Adds older samples (from candles) ahead of the live ones; newer ones are ignored. */
  seed(asset: string, points: readonly PricePoint[], now: number): void;
  contextFor(asset: string, now: number): SignalContext;
}

/** In-memory store, one bounded series per asset. */
export function createSignalStore({ sampleMs, retainMs }: SignalStoreOptions): SignalStore {
  const history = new Map<string, readonly PricePoint[]>();
  const news = new Map<string, readonly NewsPoint[]>();
  const events = new Map<string, readonly ScheduledEvent[]>();
  const lastSample = { at: Number.NEGATIVE_INFINITY };

  const keep = <T extends { readonly ts: number }>(points: readonly T[], now: number) =>
    points.filter((p) => p.ts >= now - retainMs);

  return {
    recordTick(tick, now) {
      if (now - lastSample.at < sampleMs) return;
      lastSample.at = now;
      for (const [asset, price] of Object.entries(tick.prices)) {
        if (!(price > 0)) continue;
        const point = {
          ts: now,
          price,
          volume: tick.volumes?.[asset] ?? 0,
          minute: tick.marketMinute,
        };
        history.set(asset, [...keep(history.get(asset) ?? [], now), point]);
      }
    },
    recordNews(tickers, score, ts) {
      const clamped = Math.max(-1, Math.min(1, score));
      for (const ticker of new Set(tickers)) {
        news.set(ticker, [...keep(news.get(ticker) ?? [], ts), { ts, score: clamped }]);
      }
    },
    recordEvent(ticker, event) {
      const others = (events.get(ticker) ?? []).filter(
        (e) => e.id !== event.id && e.scheduledAt >= event.scheduledAt - retainMs
      );
      events.set(ticker, [...others, event]);
    },
    seed(asset, points, now) {
      const live = history.get(asset) ?? [];
      const firstLive = live[0]?.ts ?? Number.POSITIVE_INFINITY;
      const older = points.filter((p) => p.ts < firstLive);
      history.set(asset, keep([...older, ...live], now));
    },
    contextFor(asset, now) {
      return {
        history: history.get(asset) ?? [],
        news: keep(news.get(asset) ?? [], now),
        events: events.get(asset) ?? [],
      };
    },
  };
}
