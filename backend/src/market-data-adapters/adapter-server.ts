import "#veta/bootstrap";
import { intelligencePool } from "#veta/db";
import { json, serveJsonService } from "#veta/http";
import { logger } from "#veta/logger";
import { createProducer } from "#veta/messaging";
import type { MarketAdapterEvent, RealSignal } from "#veta/types/intelligence";
import { createMarketEventStore } from "../lib/intelligence/market-event-store.ts";
import { armIdleExit } from "../shared/idle-exit.ts";
import { seedEarningsEvents } from "./earnings-adapter.ts";
import { seedEconomicEvents } from "./economic-adapter.ts";
import { fetchEdgarSignals, fetchFinnhubEarningsSignals } from "./edgar-adapter.ts";

const PORT = Number(process.env.MARKET_DATA_ADAPTERS_PORT) || 5_016;
const MARKET_SIM_URL = process.env.MARKET_SIM_URL || "http://localhost:5000";
const VERSION = process.env.COMMIT_SHA || "dev";

const eventStore = createMarketEventStore(intelligencePool);

// In-memory ring buffer for fast serving of current events
const events: MarketAdapterEvent[] = [];

// In-memory store for real-world signals (earnings + EDGAR 8-K)
const signals: RealSignal[] = [];
const MAX_SIGNALS = 5_000;

function storeSignal(sig: RealSignal): void {
  if (signals.some((s) => s.id === sig.id)) return;
  signals.unshift(sig);
  if (signals.length > MAX_SIGNALS) signals.length = MAX_SIGNALS;
}

function storeEvent(ev: MarketAdapterEvent): void {
  events.push(ev);
  if (events.length > 2000) events.splice(0, events.length - 2000);
}

const producer = await createProducer("market-data-adapters").catch((err) => {
  logger.warn("Redpanda unavailable", { err });
  return null;
});

export async function publishEvent(ev: MarketAdapterEvent, source = "synthetic"): Promise<void> {
  storeEvent(ev);
  await eventStore.upsertEvent(ev, source).catch((err) => {
    logger.warn("DB upsert error", { err });
  });
  if (!producer) return;
  await producer.send("market.external.events", ev).catch(() => {});
}

let knownSymbols: string[] = [];

async function loadSymbols(): Promise<void> {
  try {
    const res = await fetch(`${MARKET_SIM_URL}/assets`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return;
    const assets = (await res.json()) as { symbol: string }[];
    knownSymbols = assets.map((a) => a.symbol);
    logger.info(`Loaded ${knownSymbols.length} symbols`);
  } catch {
    logger.warn("Could not load symbols from market-sim, using fallback list");
    knownSymbols = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA", "BRK", "JPM", "UNH"];
  }
}

async function seedEvents(): Promise<void> {
  await loadSymbols();
  if (knownSymbols.length === 0) return;

  const [earningsEvents, economicEvents] = await Promise.all([
    seedEarningsEvents(knownSymbols),
    seedEconomicEvents(),
  ]);

  const earningsSource = earningsEvents.some((e) => e.id.startsWith("finnhub-"))
    ? "finnhub"
    : "synthetic";
  const economicSource = economicEvents.some((e) => e.id.startsWith("finnhub-"))
    ? "finnhub"
    : "synthetic";

  logger.info(
    `Seeding ${earningsEvents.length} earnings (${earningsSource}) + ${economicEvents.length} economic (${economicSource}) events`
  );

  for (const ev of earningsEvents) await publishEvent(ev, earningsSource);
  for (const ev of economicEvents) await publishEvent(ev, economicSource);
}

async function refreshSignals(): Promise<void> {
  await loadSymbols();
  if (knownSymbols.length === 0) return;
  const realSymbols = knownSymbols.filter((s) => !s.includes("SIM") && !s.includes("TEST"));

  const finnhubKey = process.env.FINNHUB_KEY;
  const [edgarBatch, finnhubBatch] = await Promise.all([
    fetchEdgarSignals(realSymbols.slice(0, 20)),
    finnhubKey ? fetchFinnhubEarningsSignals(realSymbols.slice(0, 50), finnhubKey) : [],
  ]);

  for (const sig of [...edgarBatch, ...finnhubBatch]) {
    storeSignal(sig);
  }
  logger.info(
    `Signals refreshed: ${edgarBatch.length} EDGAR + ${finnhubBatch.length} Finnhub = ${signals.length} total`
  );
}

seedEvents().catch((err) => {
  logger.warn("Initial event seed failed", { err });
});
setInterval(
  async () => {
    await seedEvents();
  },
  7 * 24 * 60 * 60 * 1000
);

refreshSignals().catch((err) => {
  logger.warn("Initial signal refresh failed", { err });
});
setInterval(
  async () => {
    await refreshSignals();
  },
  4 * 60 * 60 * 1000
);

// The weekly seed job above is short-lived and doesn't need to touch() idleExit.
const IDLE_TIMEOUT_MS =
  Number(process.env.MARKET_DATA_ADAPTERS_IDLE_TIMEOUT_SECONDS ?? "600") * 1_000;
const idleExit = armIdleExit(IDLE_TIMEOUT_MS);

serveJsonService({
  port: PORT,
  service: "market-data-adapters",
  version: VERSION,
  health: () => ({ eventCount: events.length }),
  onRequest: () => idleExit.touch(),
  // fallow-ignore-next-line complexity
  handler: async (req, url, path) => {
    if (path === "/signals" && req.method === "GET") {
      const symbol = url.searchParams.get("symbol") ?? undefined;
      const category = url.searchParams.get("category") ?? undefined;
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 100), 500);
      let filtered = signals;
      if (symbol) filtered = filtered.filter((s) => s.symbol === symbol);
      if (category) filtered = filtered.filter((s) => s.category === category);
      return json(filtered.slice(0, limit));
    }

    if (path === "/signals/refresh" && req.method === "POST") {
      refreshSignals().catch((err) => {
        logger.warn("Manual signal refresh failed", { err });
      });
      return json({ status: "refreshing" });
    }

    if (path === "/events" && req.method === "GET") {
      const ticker = url.searchParams.get("ticker") ?? undefined;
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), 500);
      const now = Date.now();
      const fromTs = now - 7 * 24 * 60 * 60 * 1000;
      const toTs = now + 90 * 24 * 60 * 60 * 1000;

      // Serve from DB (survives restarts); fall back to in-memory on DB error
      const dbEvents = await eventStore.getEvents(fromTs, toTs, ticker).catch(() => null);
      if (dbEvents !== null) {
        return json(dbEvents.slice(0, limit));
      }

      let filtered = events.filter((e) => e.scheduledAt >= fromTs && e.scheduledAt <= toTs);
      if (ticker) {
        filtered = filtered.filter((e) => e.ticker === ticker || !e.ticker);
      }
      filtered.sort((a, b) => a.scheduledAt - b.scheduledAt);
      return json(filtered.slice(0, limit));
    }

    return json({ error: "Not Found" }, 404);
  },
});

logger.info(`Running on port ${PORT}`);
