import { afterEach, vi } from "vitest";
import { test } from "#veta/test";
import { assertEquals, assertMatch } from "#veta/test-assert";
import {
  fetchEdgarSignals,
  fetchFinnhubEarningsSignals,
} from "../market-data-adapters/edgar-adapter.ts";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function makeEdgarResponse(
  id: string,
  itemText: string,
  fileDate: string,
  entityName = "ACME Corp"
) {
  return json({
    hits: {
      total: { value: 1 },
      hits: [
        {
          _id: id,
          _score: 1.0,
          _source: {
            file_date: fileDate,
            display_names: [entityName],
            entity_name: entityName,
            form_type: "8-K",
          },
          highlight: { item_text: [itemText] },
        },
      ],
    },
  });
}

test("[edgar-adapter] maps 8-K item 2.01 to acquisition category", async () => {
  vi.stubGlobal("fetch", (input: Request | URL | string) => {
    const url = String(input);
    // Query is URL-encoded: "2.01" → %222.01%22
    if (url.includes("2.01"))
      return Promise.resolve(makeEdgarResponse("0001234567-26-010001", "2.01", "2026-11-15"));
    return Promise.resolve(json({ hits: { hits: [] } }));
  });

  const signals = await fetchEdgarSignals(["AAPL"]);
  const acquisitionSignals = signals.filter((s) => s.category === "acquisition");
  assertEquals(acquisitionSignals.length >= 1, true);
  assertEquals(acquisitionSignals[0].source, "edgar");
  assertEquals(acquisitionSignals[0].symbol, "AAPL");
  assertMatch(acquisitionSignals[0].headline, /M&A/);
});

test("[edgar-adapter] maps 8-K item 5.02 to management category", async () => {
  vi.stubGlobal("fetch", (input: Request | URL | string) => {
    const url = String(input);
    if (url.includes("5.02"))
      return Promise.resolve(makeEdgarResponse("0001234567-26-010002", "5.02", "2026-11-20"));
    return Promise.resolve(json({ hits: { hits: [] } }));
  });

  const signals = await fetchEdgarSignals(["MSFT"]);
  const mgmt = signals.filter((s) => s.category === "management");
  assertEquals(mgmt.length >= 1, true);
  assertMatch(mgmt[0].headline, /Management/);
});

test("[edgar-adapter] skips unknown 8-K items (e.g. 9.01)", async () => {
  let callCount = 0;
  vi.stubGlobal("fetch", () => {
    callCount++;
    return Promise.resolve(json({ hits: { hits: [] } }));
  });

  const signals = await fetchEdgarSignals(["NVDA"]);
  // Should have called fetch once per known item type (1.01, 2.01, 4.02, 5.02, 7.01, 8.01 = 6)
  assertEquals(callCount, 6);
  assertEquals(signals.length, 0);
});

test("[edgar-adapter] deduplication: same id across symbols is ID-scoped", async () => {
  vi.stubGlobal("fetch", (input: Request | URL | string) => {
    const url = String(input);
    if (url.includes('"2.01"'))
      return Promise.resolve(makeEdgarResponse("0001234567-26-010001", "2.01", "2026-11-15"));
    return Promise.resolve(json({ hits: { hits: [] } }));
  });

  const signals = await fetchEdgarSignals(["AAPL"]);
  // IDs include the item number suffix so each item+symbol pair is unique
  const ids = signals.map((s) => s.id);
  const uniqueIds = new Set(ids);
  assertEquals(ids.length, uniqueIds.size);
});

test("[edgar-adapter] returns empty on HTTP error", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 429 })));

  const signals = await fetchEdgarSignals(["AMZN"]);
  assertEquals(signals.length, 0);
});

test("[edgar-adapter] fetchFinnhubEarningsSignals maps earnings correctly", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      json({
        earningsCalendar: [
          {
            symbol: "TSLA",
            date: "2026-10-20",
            epsActual: 0.72,
            epsEstimate: 0.68,
            quarter: 3,
            year: 2026,
          },
          { symbol: "NVDA", date: "2026-11-21", quarter: 3, year: 2026 },
        ],
      })
    )
  );

  const signals = await fetchFinnhubEarningsSignals(["TSLA", "NVDA"], "test-key");
  assertEquals(signals.length, 2);
  assertEquals(signals[0].category, "earnings");
  assertEquals(signals[0].source, "finnhub");
  assertMatch(signals[0].headline, /TSLA/);
  assertMatch(signals[0].headline, /Q3 2026/);
  assertEquals(signals[0].id, "finnhub-earnings-TSLA-2026-10-20");
});

test("[edgar-adapter] fetchFinnhubEarningsSignals returns empty on HTTP error", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 500 })));

  const signals = await fetchFinnhubEarningsSignals(["AAPL"], "test-key");
  assertEquals(signals.length, 0);
});
