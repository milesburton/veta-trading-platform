import { logger } from "#veta/logger";
import type { RealSignal, RealSignalCategory } from "#veta/types/intelligence";

// SEC EDGAR full-text search API — no key required.
// Contact info required by SEC in User-Agent; source from env.
const EDGAR_CONTACT = process.env.EDGAR_CONTACT_EMAIL ?? "admin@example.com";
const EDGAR_USER_AGENT = `veta-trading-platform/1.0 (${EDGAR_CONTACT})`;

// 8-K item numbers → signal categories.
// Items not in this map are ignored.
const ITEM_CATEGORY: Record<string, RealSignalCategory> = {
  "1.01": "acquisition", // Material definitive agreement (M&A)
  "2.01": "acquisition", // Completion of acquisition or disposition
  "4.02": "disclosure", // Non-reliance on previously issued financials
  "5.02": "management", // Departure/appointment of directors or officers
  "7.01": "disclosure", // Regulation FD disclosure
  "8.01": "disclosure", // Other events
};

// SEC limits clients to 10 requests/second. We stay comfortably under with
// 150 ms between calls, giving ~6.6 req/s.
const MIN_INTERVAL_MS = 150;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface EdgarHit {
  _id: string;
  _source: {
    file_date?: string;
    display_names?: string[];
    entity_name?: string;
    form_type?: string;
    file_num?: string;
    period_of_report?: string;
    biz_location?: string;
    inc_states?: string;
  };
  _score: number;
  highlight?: { item_text?: string[] };
}

interface EdgarSearchResponse {
  hits?: {
    hits?: EdgarHit[];
    total?: { value: number };
  };
}

function extractHeadline(hit: EdgarHit, symbol: string, category: RealSignalCategory): string {
  const entity = hit._source.display_names?.[0] ?? hit._source.entity_name ?? symbol;
  const categoryLabel: Record<RealSignalCategory, string> = {
    earnings: "Earnings",
    acquisition: "M&A / Definitive Agreement",
    regulatory: "Regulatory",
    management: "Management Change",
    disclosure: "Material Disclosure",
  };
  const date = hit._source.file_date ?? "";
  return `${entity} — 8-K ${categoryLabel[category]}${date ? ` (${date})` : ""}`;
}

function filingUrl(id: string): string {
  // id is of the form "0001234567-26-012345"; convert to URL path
  const clean = id.replace(/-/g, "");
  if (clean.length < 18)
    return `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&search_text=${encodeURIComponent(id)}`;
  const cik = clean.slice(0, 10);
  const suffix = clean.slice(10);
  return `https://www.sec.gov/Archives/edgar/data/${parseInt(cik, 10)}/${clean}/${parseInt(cik, 10)}-${suffix.slice(0, 2)}-${suffix.slice(2)}-index.htm`;
}

async function fetchEdgarFilings(
  symbol: string,
  items: string[],
  fromDate: string
): Promise<RealSignal[]> {
  const signals: RealSignal[] = [];
  const now = Date.now();

  for (const item of items) {
    const category = ITEM_CATEGORY[item];
    if (!category) continue;

    const query = encodeURIComponent(`"${symbol}" "${item}"`);
    const url =
      `https://efts.sec.gov/LATEST/search-index?q=${query}&forms=8-K` +
      `&dateRange=custom&startdt=${fromDate}`;

    try {
      const res = await fetch(url, {
        headers: { "User-Agent": EDGAR_USER_AGENT },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        logger.warn(`EDGAR search returned ${res.status} for ${symbol} item ${item}`);
        await sleep(MIN_INTERVAL_MS);
        continue;
      }
      const data = (await res.json()) as EdgarSearchResponse;
      const hits = data.hits?.hits ?? [];
      for (const hit of hits.slice(0, 5)) {
        const filedAt = hit._source.file_date ? new Date(hit._source.file_date).getTime() : now;
        signals.push({
          id: `edgar-${hit._id}-${item}`,
          category,
          symbol,
          headline: extractHeadline(hit, symbol, category),
          source: "edgar",
          filingUrl: filingUrl(hit._id),
          filedAt,
          ts: now,
        });
      }
    } catch (err) {
      logger.warn(`EDGAR fetch failed for ${symbol} item ${item}`, { err });
    }

    await sleep(MIN_INTERVAL_MS);
  }

  return signals;
}

export async function fetchEdgarSignals(symbols: string[]): Promise<RealSignal[]> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const items = Object.keys(ITEM_CATEGORY);
  const all: RealSignal[] = [];

  for (const symbol of symbols) {
    const results = await fetchEdgarFilings(symbol, items, thirtyDaysAgo);
    all.push(...results);
    // Extra gap between symbols to stay well within rate limits
    await sleep(MIN_INTERVAL_MS);
  }

  logger.info(`EDGAR adapter: fetched ${all.length} signals for ${symbols.length} symbols`);
  return all;
}

export async function fetchFinnhubEarningsSignals(
  symbols: string[],
  apiKey: string
): Promise<RealSignal[]> {
  const now = new Date();
  const from = new Date(now.getTime() - 30 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 90 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const symbolParam = symbols.slice(0, 50).join(",");
  const url = `https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&symbol=${symbolParam}&token=${apiKey}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      logger.warn(`Finnhub earnings returned ${res.status}`);
      return [];
    }
    type FinnhubEarning = {
      symbol: string;
      date: string;
      epsActual?: number | null;
      epsEstimate?: number | null;
      quarter?: number | null;
      year?: number | null;
    };
    const data = (await res.json()) as { earningsCalendar?: FinnhubEarning[] };
    const list = data.earningsCalendar ?? [];
    const nowMs = Date.now();
    return list
      .filter((e) => e.symbol && e.date)
      .map((e) => {
        const q = e.quarter != null && e.year != null ? ` Q${e.quarter} ${e.year}` : "";
        return {
          id: `finnhub-earnings-${e.symbol}-${e.date}`,
          category: "earnings" as const,
          symbol: e.symbol,
          headline: `${e.symbol}${q} Earnings`,
          source: "finnhub" as const,
          filedAt: new Date(e.date).getTime(),
          ts: nowMs,
        };
      });
  } catch (err) {
    logger.warn("Finnhub earnings signal fetch failed", { err });
    return [];
  }
}
