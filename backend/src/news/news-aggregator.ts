import "#veta/bootstrap";
import { readFileSync, writeFileSync } from "node:fs";
import { corsOptions, json, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createProducer } from "#veta/messaging";
import type { NewsEvent } from "#veta/types/intelligence";
import { waitForUrl } from "#veta/wait-for";
import { extractTickers, scoreSentiment, slugify } from "./news-analysis.ts";

const PORT = Number(process.env.NEWS_AGGREGATOR_PORT) || 5_013;
const MARKET_SIM_URL = process.env.MARKET_SIM_URL || "http://localhost:5000";
const POLL_INTERVAL_MS = Number(process.env.NEWS_POLL_INTERVAL_MS) || 120_000;
const VERSION = process.env.COMMIT_SHA || "dev";
const MAX_ITEMS_PER_SYMBOL = 100;
const POLL_CONCURRENCY = Number(process.env.NEWS_POLL_CONCURRENCY) || 8;
const SOURCES_FILE = process.env.NEWS_SOURCES_FILE ?? "./news_sources.json";

logger.info(`Starting, poll=${POLL_INTERVAL_MS}ms`);

interface NewsSource {
  id: string;
  label: string;
  rssTemplate: string;
  enabled: boolean;
  symbolSpecific: boolean;
  /** API key stored server-side only; never sent to the UI */
  apiKey?: string;
}

interface SourceHealth {
  lastSuccess: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  itemCount: number;
}

const sourceHealth = new Map<string, SourceHealth>();

function getHealth(id: string): SourceHealth {
  let h = sourceHealth.get(id);
  if (!h) {
    h = { lastSuccess: null, lastError: null, lastErrorAt: null, itemCount: 0 };
    sourceHealth.set(id, h);
  }
  return h;
}

function recordHealthSuccess(id: string): void {
  const h = getHealth(id);
  h.lastSuccess = Date.now();
  h.lastError = null;
  h.lastErrorAt = null;
}

function recordHealthError(id: string, err: string): void {
  const h = getHealth(id);
  h.lastError = err;
  h.lastErrorAt = Date.now();
}

function incrementItemCount(id: string, n: number): void {
  getHealth(id).itemCount += n;
}

function sourceToPublic(source: NewsSource) {
  return {
    id: source.id,
    label: source.label,
    rssTemplate: source.rssTemplate,
    enabled: source.enabled,
    symbolSpecific: source.symbolSpecific,
    apiKeyConfigured: Boolean(source.apiKey),
    health: getHealth(source.id),
  };
}

const DEFAULT_SOURCES: NewsSource[] = [
  {
    id: "yahoo-finance",
    label: "Yahoo Finance",
    rssTemplate: "https://feeds.finance.yahoo.com/rss/2.0/headline?s={symbol}&region=US&lang=en-US",
    enabled: true,
    symbolSpecific: true,
  },
  {
    id: "marketwatch",
    label: "MarketWatch",
    rssTemplate: "https://feeds.marketwatch.com/marketwatch/topstories/",
    enabled: true,
    symbolSpecific: false,
  },
  {
    id: "investing-com",
    label: "Investing.com",
    rssTemplate: "https://www.investing.com/rss/news.rss",
    enabled: true,
    symbolSpecific: false,
  },
];

const PRIVATE_HOST_PATTERN =
  /^(localhost|.*\.(local|internal|localdomain)|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i;

export function isAllowedFeedTemplate(template: unknown): boolean {
  if (typeof template !== "string") return false;
  try {
    const url = new URL(template.replace("{symbol}", "SYMBOL"));
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.hostname.includes(".") &&
      !PRIVATE_HOST_PATTERN.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function loadSources(): NewsSource[] {
  try {
    const raw = readFileSync(SOURCES_FILE, "utf8");
    const parsed = JSON.parse(raw) as NewsSource[];
    return parsed.filter((s) => isAllowedFeedTemplate(s.rssTemplate));
  } catch {
    return DEFAULT_SOURCES.map((s) => ({ ...s }));
  }
}

function saveSources(): void {
  try {
    writeFileSync(SOURCES_FILE, JSON.stringify(SOURCES, null, 2));
  } catch (e) {
    logger.warn(`Could not persist sources: ${e}`);
  }
}

const SOURCES: NewsSource[] = loadSources();

export interface NewsItem {
  id: string;
  symbol: string;
  headline: string;
  source: string;
  url: string;
  publishedAt: number;
  sentiment: "positive" | "negative" | "neutral";
  sentimentScore: number;
  relatedSymbols: string[];
}

const newsBySymbol = new Map<string, NewsItem[]>();
const seenIds = new Set<string>();
const SEEN_IDS_MAX = 50_000;
let knownSymbols: string[] = [];

function storeItem(item: NewsItem): void {
  const list = newsBySymbol.get(item.symbol) ?? [];
  list.unshift(item);
  if (list.length > MAX_ITEMS_PER_SYMBOL) list.length = MAX_ITEMS_PER_SYMBOL;
  newsBySymbol.set(item.symbol, list);
}

function totalItems(): number {
  return [...newsBySymbol.values()].reduce((sum, v) => sum + v.length, 0);
}

interface RssItem {
  title?: string;
  link?: string;
  pubDate?: string;
  guid?: string;
  description?: string;
}

function extractTag(xml: string, tag: string): string | undefined {
  const m = xml.match(
    new RegExp(`<${tag}[^>]*>(?:<![CDATA[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`, "i")
  );
  if (!m) return undefined;
  return m[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .trim();
}

function parseRss(xml: string): RssItem[] {
  const blocks = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return blocks.map((block) => {
    const linkTag = extractTag(block, "link");
    const fbMatch = block.match(/<feedburner:origLink>([^<]+)<\/feedburner:origLink>/i);
    return {
      title: extractTag(block, "title"),
      link: linkTag ?? fbMatch?.[1],
      pubDate: extractTag(block, "pubDate") ?? extractTag(block, "dc:date"),
      guid: extractTag(block, "guid"),
      description: extractTag(block, "description"),
    };
  });
}

const VETA_USER_AGENT = "veta-news-aggregator/1.0 (+https://veta-trading-platform)";

async function fetchRss(url: string, sourceId: string): Promise<RssItem[]> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": VETA_USER_AGENT,
        Accept: "application/rss+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      recordHealthError(sourceId, `HTTP ${res.status}`);
      return [];
    }
    const contentType = res.headers.get("content-type") ?? "";
    let items: RssItem[];
    if (contentType.includes("json")) {
      const data = (await res.json()) as { status?: string; items?: RssItem[] };
      items = data.status === "ok" && Array.isArray(data.items) ? data.items : [];
    } else {
      items = parseRss(await res.text());
    }
    if (items.length > 0) recordHealthSuccess(sourceId);
    return items;
  } catch (err) {
    recordHealthError(sourceId, err instanceof Error ? err.message : String(err));
    return [];
  }
}

const producer = await createProducer("news-aggregator").catch((err) => {
  logger.warn("Redpanda unavailable", { err });
  return null;
});

async function publishItem(item: NewsItem): Promise<void> {
  if (!producer) return;
  await producer.send("news.feed", item).catch(() => {});
  await producer
    .send("news.signal", {
      symbol: item.symbol,
      sentiment: item.sentiment,
      score: item.sentimentScore,
      headline: item.headline,
      source: item.source,
      ts: item.publishedAt,
    })
    .catch(() => {});
  const normScore = Math.max(-1, Math.min(1, item.sentimentScore / 3));
  const newsEvent: NewsEvent = {
    id: item.id,
    source: item.source,
    headline: item.headline,
    tickers: [item.symbol, ...item.relatedSymbols]
      .filter((v, i, a) => a.indexOf(v) === i)
      .slice(0, 5),
    sentiment: item.sentiment,
    sentimentScore: normScore,
    relevanceScore: item.relatedSymbols.length > 0 ? 0.8 : 0.5,
    publishedAt: item.publishedAt,
    ts: Date.now(),
  };
  await producer.send("news.events.normalised", newsEvent).catch(() => {});
}

async function ingestItem(source: NewsSource, symbol: string, raw: RssItem): Promise<boolean> {
  const headline = raw.title ?? "";
  if (!headline) return false;

  const id = raw.guid ?? raw.link ?? headline;
  const itemKey = `${source.id}:${id}`;
  if (seenIds.has(itemKey)) return false;
  if (seenIds.size >= SEEN_IDS_MAX) {
    for (const k of [...seenIds].slice(0, Math.floor(SEEN_IDS_MAX / 4))) {
      seenIds.delete(k);
    }
  }
  seenIds.add(itemKey);

  const { sentiment, score } = scoreSentiment(headline);
  const item: NewsItem = {
    id: itemKey,
    symbol,
    headline,
    source: source.label,
    url: raw.link ?? "",
    publishedAt: raw.pubDate ? new Date(raw.pubDate).getTime() : Date.now(),
    sentiment,
    sentimentScore: score,
    relatedSymbols: extractTickers(headline),
  };

  storeItem(item);
  await publishItem(item);
  return true;
}

async function ingestAll(
  source: NewsSource,
  pairs: readonly (readonly [string, RssItem])[]
): Promise<number> {
  const results: boolean[] = [];
  for (const [symbol, raw] of pairs) {
    results.push(await ingestItem(source, symbol, raw));
  }
  return results.filter(Boolean).length;
}

async function pollSymbolSpecific(source: NewsSource, symbol: string): Promise<void> {
  const url = source.rssTemplate.replace("{symbol}", encodeURIComponent(symbol));
  const items = await fetchRss(url, source.id);
  const newCount = await ingestAll(
    source,
    items.map((raw) => [symbol, raw] as const)
  );
  if (newCount > 0) {
    incrementItemCount(source.id, newCount);
    logger.info(`${source.label} → ${symbol}: +${newCount} items`);
  }
}

async function pollGeneral(source: NewsSource): Promise<void> {
  const items = await fetchRss(source.rssTemplate, source.id);
  const symbols = new Set(knownSymbols);
  const pairs = items.flatMap((raw) =>
    extractTickers(`${raw.title ?? ""} ${raw.description ?? ""}`)
      .filter((ticker) => symbols.has(ticker))
      .map((ticker) => [ticker, raw] as const)
  );
  const newCount = await ingestAll(source, pairs);
  if (newCount > 0) {
    incrementItemCount(source.id, newCount);
    logger.info(`${source.label}: +${newCount} items`);
  }
}

async function inBatches<T>(
  items: readonly T[],
  size: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.allSettled(items.slice(i, i + size).map(fn));
  }
}

async function pollAll(): Promise<void> {
  const enabledSources = SOURCES.filter((s) => s.enabled);
  if (enabledSources.length === 0 || knownSymbols.length === 0) return;

  const symbolSpecific = enabledSources.filter((s) => s.symbolSpecific);
  const general = enabledSources.filter((s) => !s.symbolSpecific);

  await inBatches(general, POLL_CONCURRENCY, pollGeneral);

  const jobs = symbolSpecific.flatMap((source) =>
    knownSymbols.map((symbol) => [source, symbol] as const)
  );
  await inBatches(jobs, POLL_CONCURRENCY, ([source, symbol]) => pollSymbolSpecific(source, symbol));
}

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
    logger.warn(`Could not load symbols from market-sim`);
  }
}

(async () => {
  const ready = await waitForUrl(`${MARKET_SIM_URL}/health`, { timeoutMs: 60_000 });
  if (!ready) logger.warn("market-sim not reachable after 60s, proceeding anyway");
  await loadSymbols();
  await pollAll();
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await loadSymbols();
      await pollAll();
    } finally {
      polling = false;
    }
  }, POLL_INTERVAL_MS);
})();

serveFetch({ port: PORT }, async (req) => {
  if (req.method === "OPTIONS") {
    return corsOptions();
  }

  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return json({
      service: "news-aggregator",
      version: VERSION,
      status: "ok",
      sources: SOURCES.map(({ id, label, enabled }) => ({
        id,
        label,
        enabled,
      })),
      itemCount: totalItems(),
      symbolCount: knownSymbols.length,
    });
  }

  if (req.method === "GET" && path === "/news") {
    const symbol = url.searchParams.get("symbol");
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 20), MAX_ITEMS_PER_SYMBOL);
    if (!symbol) return json({ error: "symbol is required" }, 400);
    const items = (newsBySymbol.get(symbol) ?? []).slice(0, limit);
    return json(items);
  }

  if (req.method === "GET" && path === "/sources") {
    return json(SOURCES.map(sourceToPublic));
  }

  const sourceMatch = path.match(/^\/sources\/([^/]+)\/(enable|disable|toggle|test)$/);
  if (req.method === "POST" && sourceMatch) {
    const [, id, action] = sourceMatch;
    const source = SOURCES.find((s) => s.id === id);
    if (!source) return json({ error: "source not found" }, 404);

    if (action === "test") {
      const testUrl = source.symbolSpecific
        ? source.rssTemplate.replace("{symbol}", encodeURIComponent(knownSymbols[0] ?? "AAPL"))
        : source.rssTemplate;
      const items = await fetchRss(testUrl, source.id);
      return json({ ok: items.length > 0, itemCount: items.length, url: testUrl });
    }

    if (action === "enable") source.enabled = true;
    else if (action === "disable") source.enabled = false;
    else source.enabled = !source.enabled;
    saveSources();
    logger.info(`Source ${id} → enabled=${source.enabled}`);
    return json(sourceToPublic(source));
  }

  // POST /sources, create a new source
  if (req.method === "POST" && path === "/sources") {
    let body: Partial<NewsSource & { apiKey?: string }>;
    try {
      body = (await req.json()) as Partial<NewsSource>;
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    const { label, rssTemplate, symbolSpecific = false, enabled = true, apiKey } = body;
    if (!label || !rssTemplate) {
      return json({ error: "label and rssTemplate are required" }, 400);
    }
    if (!isAllowedFeedTemplate(rssTemplate)) {
      return json({ error: "rssTemplate must be a public https URL" }, 400);
    }
    const id = slugify(label) || `source-${Date.now()}`;
    if (SOURCES.some((s) => s.id === id)) {
      return json({ error: "source with this id already exists" }, 409);
    }
    const newSource: NewsSource = { id, label, rssTemplate, enabled, symbolSpecific };
    if (apiKey) newSource.apiKey = apiKey;
    SOURCES.push(newSource);
    saveSources();
    logger.info(`Source created: ${id}`);
    return json(sourceToPublic(newSource), 201);
  }

  // PUT /sources/:id, update label, rssTemplate, symbolSpecific, apiKey
  const putMatch = path.match(/^\/sources\/([^/]+)$/);
  if (req.method === "PUT" && putMatch) {
    const [, id] = putMatch;
    const source = SOURCES.find((s) => s.id === id);
    if (!source) return json({ error: "source not found" }, 404);
    let body: Partial<NewsSource & { apiKey?: string | null }>;
    try {
      body = (await req.json()) as Partial<NewsSource & { apiKey?: string | null }>;
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    if (body.rssTemplate !== undefined && !isAllowedFeedTemplate(body.rssTemplate)) {
      return json({ error: "rssTemplate must be a public https URL" }, 400);
    }
    if (body.label !== undefined) source.label = body.label;
    if (body.rssTemplate !== undefined) source.rssTemplate = body.rssTemplate;
    if (body.symbolSpecific !== undefined) source.symbolSpecific = body.symbolSpecific;
    if (body.enabled !== undefined) source.enabled = body.enabled;
    if ("apiKey" in body) {
      if (body.apiKey) source.apiKey = body.apiKey;
      else delete source.apiKey;
    }
    saveSources();
    logger.info(`Source updated: ${id}`);
    return json(sourceToPublic(source));
  }

  // DELETE /sources/:id, remove a source
  if (req.method === "DELETE" && putMatch) {
    const [, id] = putMatch;
    const idx = SOURCES.findIndex((s) => s.id === id);
    if (idx === -1) return json({ error: "source not found" }, 404);
    SOURCES.splice(idx, 1);
    saveSources();
    logger.info(`Source deleted: ${id}`);
    return corsOptions();
  }

  return json({ error: "Not Found" }, 404);
});
