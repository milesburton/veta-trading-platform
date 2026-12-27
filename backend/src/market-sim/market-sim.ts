import "#veta/bootstrap";
import { marketSimPool } from "#veta/db";
import { serveFetch, upgradeWebSocket } from "#veta/http";
import { logger } from "#veta/logger";
import { US_EQUITY_CALENDAR } from "#veta/market-calendars";
import type { OrderBookLevel, OrderBookSnapshot, MarketFeed } from "#veta/market-client";
import { createProducer } from "#veta/messaging";
import { recordGauge } from "#veta/telemetry";
import { intradayVolumeFactor } from "#veta/time-scale";
import { resolveTradeDate } from "#veta/trading-calendar";
import { BOND_ASSET_MAP, BOND_ASSETS } from "./bond-assets.ts";
import {
  COMMODITY_ASSET_MAP,
  COMMODITY_ASSETS,
  REAL_COMMODITY_ASSETS,
  REAL_COMMODITY_ASSET_MAP,
} from "./commodity-assets.ts";
import { FX_ASSET_MAP, FX_ASSETS, REAL_FX_ASSETS, REAL_FX_ASSET_MAP } from "./fx-assets.ts";
import { buildMarketCalendarPayload } from "./market-calendar.ts";
import {
  ASSET_CLASSES,
  type AssetClass,
  buildMarketHoursPayload,
  isAssetClassExtendedHours,
  isAssetClassOpen,
} from "./market-hours-by-asset-class.ts";
import {
  applyMarketHoursUpdate,
  createMarketHoursSettingsStore,
  marketHoursUpdateSchema,
} from "./market-hours-settings.ts";
import { parseAllowOutOfHours } from "./market-hours.ts";
import {
  advanceRegime,
  generatePrice,
  isPrewarmInProgress,
  isResetInProgress,
  marketData,
  openPrices,
  refreshSectorShocks,
  rollOpenPricesForDay,
  seedPrice,
  setAnchorPrice,
  snapshotOpenPrices,
  warmUpPrices,
} from "./price-engine.ts";
import { journalLatestCloses, type RestoreResult, restorePrices } from "./price-restore.ts";
import { nextBookRandom, nextRandom } from "./rng.ts";
import { handleSeedRoute } from "./seed-route.ts";
import {
  ASSET_MAP,
  REAL_EQUITY_ASSETS,
  REAL_EQUITY_ASSET_MAP,
  SP500_ASSETS,
} from "./sp500-assets.ts";
import {
  createSyntheticInstrumentsSettingsStore,
  syntheticInstrumentsUpdateSchema,
} from "./synthetic-instruments-settings.ts";
import {
  buildTickDiff,
  createSingleFlightPublisher,
  createTickDiffState,
  fanOutTick,
  forFeed,
  isEmptyDiff,
  lagThresholdBytes,
  parseMarketFeed,
  symbolsNeedingFreshBook,
} from "./tick-diff.ts";

const PORT = Number(process.env.MARKET_SIM_PORT) || 5_000;
const VERSION = process.env.COMMIT_SHA || "dev";
const JOURNAL_URL = `http://${process.env.JOURNAL_HOST ?? "localhost"}:${
  process.env.JOURNAL_PORT ?? "5009"
}`;
const MARKET_DATA_URL = `http://${
  process.env.MARKET_DATA_HOST ?? "localhost"
}:${process.env.MARKET_DATA_PORT ?? "5015"}`;

let overriddenSymbols = new Set<string>();

async function refreshOverrides(): Promise<void> {
  try {
    const res = await fetch(`${MARKET_DATA_URL}/overrides`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { overrides: Record<string, string> };
    overriddenSymbols = new Set(Object.keys(data.overrides));
  } catch {
    /* market-data-service unavailable */
  }
}

async function fetchRealPrice(symbol: string): Promise<void> {
  try {
    const res = await fetch(`${MARKET_DATA_URL}/quote/${encodeURIComponent(symbol)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { price: number };
    if (data.price > 0) {
      setAnchorPrice(symbol, data.price);
      logger.info(`Anchoring ${symbol} to real price: $${data.price.toFixed(4)}`);
    }
  } catch {
    /* keep cached/GBM price */
  }
}

setInterval(() => refreshOverrides().catch(() => {}), 30_000);
setInterval(
  () => {
    for (const sym of overriddenSymbols) {
      fetchRealPrice(sym).catch(() => {});
    }
  },
  5 * 60 * 1_000
);
refreshOverrides().catch(() => {});

let producer: Awaited<ReturnType<typeof createProducer>> | null = null;
createProducer("market-sim")
  .then((p) => {
    producer = p;
  })
  .catch((err) => logger.warn("Redpanda unavailable, market.ticks not published", { err }));

// KafkaJS batches concurrent sends. If Redpanda slows down, allowing the 250 ms
// tick loop to enqueue indefinitely can create an oversized batch and starve
// this service's HTTP event loop. Market ticks are ephemeral and periodic full
// snapshots let consumers recover from a skipped diff.
const publishMarketTick = createSingleFlightPublisher<unknown>(
  (value) => producer?.send("market.ticks", value) ?? Promise.resolve()
);

let syntheticInstrumentsEnabled = true;

function buildAssetLists() {
  const equities = syntheticInstrumentsEnabled ? SP500_ASSETS : REAL_EQUITY_ASSETS;
  const fx = syntheticInstrumentsEnabled ? FX_ASSETS : REAL_FX_ASSETS;
  const commodities = syntheticInstrumentsEnabled ? COMMODITY_ASSETS : REAL_COMMODITY_ASSETS;
  return {
    all: [...equities, ...fx, ...commodities, ...BOND_ASSETS],
    map: new Map([
      ...(syntheticInstrumentsEnabled ? ASSET_MAP : REAL_EQUITY_ASSET_MAP),
      ...(syntheticInstrumentsEnabled ? FX_ASSET_MAP : REAL_FX_ASSET_MAP),
      ...(syntheticInstrumentsEnabled ? COMMODITY_ASSET_MAP : REAL_COMMODITY_ASSET_MAP),
      ...BOND_ASSET_MAP,
    ]),
  };
}

let { all: ALL_ASSETS, map: ALL_ASSET_MAP } = buildAssetLists();

function refreshAssetLists() {
  ({ all: ALL_ASSETS, map: ALL_ASSET_MAP } = buildAssetLists());
}

const RESTORE_ATTEMPTS = Number(process.env.MARKET_SIM_RESTORE_ATTEMPTS) || 8;

const RESTORE_LOG: Record<RestoreResult["outcome"], (r: RestoreResult) => void> = {
  restored: (r) =>
    logger.info(`Restored ${"seeded" in r ? r.seeded : 0} prices from the journal`, {
      attempts: r.attempts,
    }),
  empty: () => logger.info("Journal has no candles yet, starting from initialPrice"),
  failed: (r) =>
    logger.error(
      "Price restore failed, starting from initialPrice: held positions will see a price jump",
      { attempts: r.attempts, error: "error" in r ? r.error : "" }
    ),
};

async function seedFromJournal(): Promise<void> {
  const result = await restorePrices(
    ALL_ASSETS.map((a) => a.symbol),
    { fetchLatest: journalLatestCloses(JOURNAL_URL), seed: seedPrice },
    { attempts: RESTORE_ATTEMPTS }
  );
  RESTORE_LOG[result.outcome](result);
}

snapshotOpenPrices();
const PREWARM_TICKS = Number(process.env.MARKET_SIM_PREWARM_TICKS) || 28_080;
warmUpPrices(PREWARM_TICKS, async () => {
  snapshotOpenPrices();
  logger.info(`Price engine pre-warmed, intraday moves seeded`);
  await seedFromJournal();
  snapshotOpenPrices();
}).catch((err) => logger.error("Price warm-up failed", { err: err as Error }));

let marketMinute = 0;
let tickCount = 0;
const TICKS_PER_MINUTE = 240;

const DEFAULT_ALLOW_OUT_OF_HOURS = parseAllowOutOfHours(process.env.MARKET_SIM_ALLOW_OUT_OF_HOURS);
let allowOutOfHours: Record<AssetClass, boolean> = {
  equity: DEFAULT_ALLOW_OUT_OF_HOURS,
  fx: DEFAULT_ALLOW_OUT_OF_HOURS,
  commodity: DEFAULT_ALLOW_OUT_OF_HOURS,
  bond: DEFAULT_ALLOW_OUT_OF_HOURS,
};

const marketHoursStore = createMarketHoursSettingsStore(marketSimPool);
marketHoursStore.load(allowOutOfHours).then((saved) => {
  if (!saved) return;
  allowOutOfHours = saved;
  logger.info("Loaded saved market hours mode", { allowOutOfHours: saved });
});

const syntheticInstrumentsStore = createSyntheticInstrumentsSettingsStore(marketSimPool);
syntheticInstrumentsStore.load(true).then((saved) => {
  if (saved === null) return;
  syntheticInstrumentsEnabled = saved;
  refreshAssetLists();
  logger.info("Loaded saved synthetic instruments mode", { syntheticInstrumentsEnabled: saved });
});

function assetClassOf(symbol: string): AssetClass {
  const meta = ALL_ASSET_MAP.get(symbol);
  return (meta?.assetClass as AssetClass | undefined) ?? "equity";
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function computeTickVolumes(minute: number): Record<string, number> {
  const factor = intradayVolumeFactor(minute);
  return ALL_ASSETS.reduce<Record<string, number>>((acc, asset) => {
    const basePerMinute = asset.dailyVolume / 390;
    const jitter = 0.7 + nextRandom() * 0.6;
    acc[asset.symbol] = Math.round(basePerMinute * factor * jitter);
    return acc;
  }, {});
}

const SOR_VENUES = [
  { mic: "XNAS", spreadMult: 1.0, depthMult: 1.0 },
  { mic: "ARCX", spreadMult: 1.08, depthMult: 0.85 },
  { mic: "BATS", spreadMult: 0.95, depthMult: 0.9 },
  { mic: "EDGX", spreadMult: 0.98, depthMult: 0.75 },
  { mic: "IEX", spreadMult: 1.02, depthMult: 0.95 },
  { mic: "MEMX", spreadMult: 0.97, depthMult: 0.65 },
  { mic: "XNYS", spreadMult: 1.05, depthMult: 1.2 },
] as const;
type SorVenueMIC = (typeof SOR_VENUES)[number]["mic"];

const LEVELS = 10;

function buildBookForVenue(
  mid: number,
  dailyVol: number,
  dailyVolume: number,
  spreadMult: number,
  depthMult: number,
  now: number
): OrderBookSnapshot {
  const spreadBps = Math.max(3, Math.min(25, dailyVol * 700 * (0.85 + nextBookRandom() * 0.3)));
  const halfSpread = mid * (spreadBps / 10_000) * spreadMult;
  const avgLotSize = Math.max(100, Math.round(dailyVolume / 5_000));
  const bids: OrderBookLevel[] = [];
  const asks: OrderBookLevel[] = [];
  for (let i = 0; i < LEVELS; i++) {
    const priceStep = halfSpread * (1 + i * 0.6);
    const decay = Math.max(0.05, 1 - i * 0.09);
    bids.push({
      price: parseFloat((mid - priceStep).toFixed(4)),
      size: Math.max(100, Math.round(avgLotSize * depthMult * decay * (0.5 + nextBookRandom()))),
    });
    asks.push({
      price: parseFloat((mid + priceStep).toFixed(4)),
      size: Math.max(100, Math.round(avgLotSize * depthMult * decay * (0.5 + nextBookRandom()))),
    });
  }
  return { bids, asks, mid, ts: now };
}

/**
 * Builds order books only for `symbols` rather than every symbol in
 * `prices`. On the recurring tick, tick-diff.ts's symbolsNeedingFreshBook()
 * already knows which symbols moved enough to be worth a fresh book,
 * building the rest anyway (then discarding them when the diff gate drops
 * them) was the dominant per-tick CPU cost at the full instrument universe
 * size. A full snapshot still passes every symbol through `symbols`.
 */
function computeOrderBook(
  prices: Record<string, number>,
  symbols: readonly string[],
  equityExtendedHours: boolean
): Record<string, OrderBookSnapshot> {
  const book: Record<string, OrderBookSnapshot> = {};
  const now = Date.now();
  for (const symbol of symbols) {
    const mid = prices[symbol];
    if (mid === undefined) continue;
    const asset = ALL_ASSET_MAP.get(symbol);
    const extHours = equityExtendedHours && (asset?.assetClass === "equity" || !asset?.assetClass);
    book[symbol] = buildBookForVenue(
      mid,
      asset?.volatility ?? 0.02,
      asset?.dailyVolume ?? 1_000_000,
      extHours ? 3.0 : 1.0,
      extHours ? 0.25 : 1.0,
      now
    );
  }
  return book;
}

function computeVenueBooks(
  prices: Record<string, number>,
  symbols: readonly string[],
  equityExtendedHours: boolean
): Record<SorVenueMIC, Record<string, OrderBookSnapshot>> {
  const result = {} as Record<SorVenueMIC, Record<string, OrderBookSnapshot>>;
  const now = Date.now();
  for (const venue of SOR_VENUES) {
    const book: Record<string, OrderBookSnapshot> = {};
    for (const symbol of symbols) {
      const mid = prices[symbol];
      if (mid === undefined) continue;
      const asset = ALL_ASSET_MAP.get(symbol);
      const extHours =
        equityExtendedHours && (asset?.assetClass === "equity" || !asset?.assetClass);
      book[symbol] = buildBookForVenue(
        mid,
        asset?.volatility ?? 0.02,
        asset?.dailyVolume ?? 1_000_000,
        extHours ? venue.spreadMult * 3.0 : venue.spreadMult,
        extHours ? venue.depthMult * 0.25 : venue.depthMult,
        now
      );
    }
    result[venue.mic] = book;
  }
  return result;
}

type SessionPhase =
  | "PRE_OPEN"
  | "OPENING_AUCTION"
  | "CONTINUOUS"
  | "CLOSING_AUCTION"
  | "HALTED"
  | "CLOSED";

// Deliberately derived from the simulated 390-minute loop (marketMinute),
// not wall-clock time, the loop compresses a trading day into ~90 seconds
// of ticks as a demo/UX choice, orthogonal to whether real-world calendar
// gating (holidays, weekends; see #veta/trading-calendar and
// isUsEquityRegularSession in market-hours.ts) allows order entry right now.
// Do not "fix" this into a wall-clock-only check, that would lose the
// fast demo pacing every consumer of sessionPhase currently relies on.
function deriveSessionPhase(minute: number): SessionPhase {
  if (minute < 5) return "PRE_OPEN";
  if (minute < 10) return "OPENING_AUCTION";
  if (minute < 380) return "CONTINUOUS";
  if (minute < 385) return "CLOSING_AUCTION";
  return "CLOSED";
}

const clients = new Map<WebSocket, MarketFeed>();
let laggingClients: ReadonlySet<WebSocket> = new Set();
let snapshotBytes: Readonly<Record<MarketFeed, number>> = { full: 0, prices: 0 };

function buildSnapshotMessage(feed: MarketFeed): string {
  const base = {
    full: true as const,
    prices: { ...marketData },
    volumes: computeTickVolumes(marketMinute),
    marketMinute,
  };
  const allSymbols = Object.keys(marketData);
  const equityExtendedHours = isAssetClassExtendedHours("equity");
  const snapshot =
    feed === "full"
      ? {
          ...base,
          orderBook: computeOrderBook(marketData, allSymbols, equityExtendedHours),
          venueBooks: computeVenueBooks(marketData, allSymbols, equityExtendedHours),
        }
      : base;
  return JSON.stringify({ event: "marketData", data: snapshot });
}

function snapshotFor(feed: MarketFeed): string {
  const message = buildSnapshotMessage(feed);
  snapshotBytes = { ...snapshotBytes, [feed]: message.length };
  return message;
}

function clientsOn(feed: MarketFeed): WebSocket[] {
  return [...clients].filter(([, f]) => f === feed).map(([socket]) => socket);
}

let tickDiffState = createTickDiffState();

function publishMarketOpenGauges(): void {
  for (const ac of ASSET_CLASSES) {
    const open = allowOutOfHours[ac] || isAssetClassOpen(ac);
    recordGauge("market_sim_asset_class_open", open ? 1 : 0, {
      description: "Whether market-sim is currently generating ticks for this asset class",
      attributes: { assetClass: ac },
    }).catch(() => {});
  }
}

publishMarketOpenGauges();
setInterval(publishMarketOpenGauges, 60_000);

const tradingDay = () => resolveTradeDate(US_EQUITY_CALENDAR, new Date()).dateStr;
rollOpenPricesForDay(tradingDay());
setInterval(() => {
  if (isResetInProgress() || isPrewarmInProgress()) return;
  const day = tradingDay();
  if (rollOpenPricesForDay(day))
    logger.info("market-sim: new trading day, opens re-taken", { day });
}, 60_000);

setInterval(() => {
  if (isResetInProgress() || isPrewarmInProgress()) return;
  tickCount++;
  if (tickCount % TICKS_PER_MINUTE === 0) {
    marketMinute = (marketMinute + 1) % 390;
  }
  advanceRegime();
  refreshSectorShocks();
  const openAssetClasses = new Set(
    ASSET_CLASSES.filter((ac) => allowOutOfHours[ac] || isAssetClassOpen(ac))
  );
  for (const asset of Object.keys(marketData)) {
    if (openAssetClasses.has(assetClassOf(asset))) generatePrice(asset);
  }

  const volumes = computeTickVolumes(marketMinute);
  const now = Date.now();
  const freshBookSymbols = symbolsNeedingFreshBook(marketData, tickDiffState, now);
  const equityExtendedHours = isAssetClassExtendedHours("equity");
  const orderBook = computeOrderBook(marketData, freshBookSymbols, equityExtendedHours);
  const venueBooks = computeVenueBooks(marketData, freshBookSymbols, equityExtendedHours);
  const sessionPhase = deriveSessionPhase(marketMinute);

  const { diff, nextState } = buildTickDiff(
    {
      prices: { ...marketData },
      openPrices: { ...openPrices },
      volumes,
      marketMinute,
      orderBook,
      venueBooks,
      sessionPhase,
    },
    tickDiffState,
    now
  );
  tickDiffState = nextState;

  if (!isEmptyDiff(diff)) {
    const results = [...new Set(clients.values())]
      .map((feed) => ({ feed, data: forFeed(diff, feed) }))
      .filter(({ data }) => !isEmptyDiff(data))
      .map(({ feed, data }) => ({
        feed,
        result: fanOutTick(
          clientsOn(feed),
          JSON.stringify({ event: "marketUpdate", data }),
          laggingClients,
          () => snapshotFor(feed),
          lagThresholdBytes(snapshotBytes[feed])
        ),
      }));
    const processedFeeds = new Set(results.map((r) => r.feed));
    const carriedLagging = [...laggingClients].filter((socket) => {
      const feed = clients.get(socket);
      return feed !== undefined && !processedFeeds.has(feed);
    });
    laggingClients = new Set([...carriedLagging, ...results.flatMap((r) => [...r.result.lagging])]);
    for (const socket of results.flatMap((r) => r.result.failed)) clients.delete(socket);
    // docs: /platform/market-simulator/
    // #region docs:venuebooks-sniper-only
    const { venueBooks: _venueBooks, ...kafkaDiff } = diff;
    // #endregion docs:venuebooks-sniper-only
    publishMarketTick(kafkaDiff);
  }
}, 250);

logger.info(`Market Simulator running on ws://localhost:${PORT}`);

serveFetch({ port: PORT }, async (req) => {
  const url = new URL(req.url);

  if (url.pathname === "/health" && req.method === "GET") {
    return new Response(JSON.stringify({ service: "market-sim", version: VERSION, status: "ok" }), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/assets" && req.method === "GET") {
    return new Response(JSON.stringify(ALL_ASSETS), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/prices" && req.method === "GET") {
    return new Response(JSON.stringify({ ...marketData }), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/market-calendar" && req.method === "GET") {
    return new Response(JSON.stringify(buildMarketCalendarPayload()), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/admin/market-hours" && req.method === "GET") {
    return new Response(JSON.stringify(buildMarketHoursPayload(allowOutOfHours)), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/admin/market-hours" && req.method === "PUT") {
    const jsonHeaders = { "Content-Type": "application/json", ...CORS_HEADERS };
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }
    const parsed = marketHoursUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({
          error: `assetClass must be omitted or one of ${ASSET_CLASSES.join(", ")}; allowOutOfHours must be a boolean`,
        }),
        { status: 400, headers: jsonHeaders }
      );
    }
    const next = applyMarketHoursUpdate(allowOutOfHours, parsed.data);
    try {
      await marketHoursStore.save(next, parsed.data.updatedBy ?? "unknown");
    } catch (err) {
      logger.error("Failed to save market hours mode", { err: err as Error });
      return new Response(JSON.stringify({ error: "Unable to save market hours setting" }), {
        status: 503,
        headers: jsonHeaders,
      });
    }
    allowOutOfHours = next;
    logger.info(
      `Out-of-hours market simulation for ${parsed.data.assetClass ?? "all asset classes"} ${parsed.data.allowOutOfHours ? "enabled" : "disabled"}`,
      { updatedBy: parsed.data.updatedBy }
    );
    return new Response(JSON.stringify(buildMarketHoursPayload(allowOutOfHours)), {
      headers: jsonHeaders,
    });
  }

  if (url.pathname === "/admin/synthetic-instruments" && req.method === "GET") {
    return new Response(JSON.stringify({ enabled: syntheticInstrumentsEnabled }), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  if (url.pathname === "/admin/synthetic-instruments" && req.method === "PUT") {
    const jsonHeaders = { "Content-Type": "application/json", ...CORS_HEADERS };
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }
    const parsed = syntheticInstrumentsUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: "enabled must be a boolean" }), {
        status: 400,
        headers: jsonHeaders,
      });
    }
    try {
      await syntheticInstrumentsStore.save(parsed.data.enabled, parsed.data.updatedBy ?? "unknown");
    } catch (err) {
      logger.error("Failed to save synthetic instruments setting", { err: err as Error });
      return new Response(
        JSON.stringify({ error: "Unable to save synthetic instruments setting" }),
        { status: 503, headers: jsonHeaders }
      );
    }
    syntheticInstrumentsEnabled = parsed.data.enabled;
    refreshAssetLists();
    logger.info(`Synthetic instruments ${parsed.data.enabled ? "enabled" : "disabled"}`, {
      updatedBy: parsed.data.updatedBy,
    });
    return new Response(JSON.stringify({ enabled: syntheticInstrumentsEnabled }), {
      headers: jsonHeaders,
    });
  }

  if (url.pathname === "/seed") {
    return handleSeedRoute(req, {
      onReset: () => {
        marketMinute = 0;
        tickCount = 0;
        tickDiffState = createTickDiffState();
      },
    });
  }

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const { socket, response } = upgradeWebSocket(req);
  const feed = parseMarketFeed(url);

  socket.onopen = () => {
    logger.info(`New WebSocket connection`, { feed });
    clients.set(socket, feed);
    socket.send(snapshotFor(feed));
  };

  socket.onmessage = (event) => {
    logger.info(`Message from client: ${event.data}`);
  };

  socket.onclose = () => {
    clients.delete(socket);
    logger.info(`WebSocket connection closed`);
  };

  return response;
});
