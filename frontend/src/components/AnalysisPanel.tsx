import { useSignal } from "@preact/signals-react";
import { Glyph } from "@veta/frontend/components/Glyph.tsx";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { useGetSignalsQuery } from "@veta/frontend/store/marketDataApi.ts";
import { useGetNewsBySymbolQuery } from "@veta/frontend/store/newsApi.ts";
import type { NewsItem } from "@veta/frontend/store/newsSlice.ts";
import { newsBatchReceived, selectNewsForSymbol } from "@veta/frontend/store/newsSlice.ts";
import type { RealSignal, RealSignalCategory } from "@veta/frontend/types/marketData.ts";
import { useEffect } from "react";

type Tab = "news" | "signals";

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// WCAG 1.4.1: each item's sentiment is a glyph, not a colour alone.
const SENTIMENT_STYLES: Record<NewsItem["sentiment"], { glyph: string; badge: string }> = {
  positive: { glyph: "▲", badge: "text-emerald-400" },
  negative: { glyph: "▼", badge: "text-red-400" },
  neutral: { glyph: "–", badge: "text-muted" },
};

const SENTIMENT_LABELS: Record<NewsItem["sentiment"], string> = {
  positive: "▲",
  negative: "▼",
  neutral: "n/a",
};

const CATEGORY_LABEL: Record<RealSignalCategory, string> = {
  earnings: "Earnings",
  acquisition: "M&A",
  regulatory: "Regulatory",
  management: "Management",
  disclosure: "Disclosure",
};

const CATEGORY_COLORS: Record<RealSignalCategory, string> = {
  earnings: "text-blue-400 bg-blue-900/30 border-blue-700/40",
  acquisition: "text-purple-400 bg-purple-900/30 border-purple-700/40",
  regulatory: "text-amber-400 bg-amber-900/30 border-amber-700/40",
  management: "text-cyan-400 bg-cyan-900/30 border-cyan-700/40",
  disclosure: "text-muted bg-panel border-divider/50",
};

function SignalBadge({ category }: { category: RealSignalCategory }) {
  return (
    <span
      className={`text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${CATEGORY_COLORS[category]}`}
    >
      {CATEGORY_LABEL[category]}
    </span>
  );
}

const ALL_CATEGORIES = "all" as const;
type CategoryFilter = RealSignalCategory | typeof ALL_CATEGORIES;

function SignalsList({ symbol }: { symbol: string | null }) {
  const categoryFilter = useSignal<CategoryFilter>(ALL_CATEGORIES);
  const {
    data: signals = [],
    isFetching,
    refetch,
  } = useGetSignalsQuery(
    {
      symbol: symbol ?? undefined,
      limit: 100,
    },
    { pollingInterval: 5 * 60_000 }
  );

  const filtered =
    categoryFilter.value === ALL_CATEGORIES
      ? signals
      : signals.filter((s) => s.category === categoryFilter.value);

  const categories: CategoryFilter[] = [
    ALL_CATEGORIES,
    "earnings",
    "acquisition",
    "management",
    "regulatory",
    "disclosure",
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Disclaimer */}
      <div className="px-3 py-1.5 bg-amber-900/20 border-b border-amber-700/30 shrink-0">
        <p className="text-[10px] text-amber-400/90 leading-tight">
          Real-world events — not reflected in simulated prices.
        </p>
      </div>

      {/* Category filter */}
      <div className="flex gap-1 px-3 py-1.5 border-b border-panel shrink-0 flex-wrap">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              categoryFilter.value = cat;
            }}
            className={`text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded border transition-colors ${
              categoryFilter.value === cat
                ? "bg-surface border-muted text-default"
                : "border-divider/50 text-subtle hover:text-muted hover:border-divider"
            }`}
          >
            {cat === ALL_CATEGORIES ? "All" : CATEGORY_LABEL[cat]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="ml-auto text-[10px] text-muted hover:text-default transition-colors disabled:opacity-40 px-1 py-0.5 rounded border border-divider hover:border-muted"
          title="Refresh signals"
        >
          <Glyph g="↺" label="Refresh signals" />
        </button>
      </div>

      {/* Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {filtered.length === 0 && (
          <div className="flex items-center justify-center h-full">
            <span className="text-[11px] text-subtle">
              {isFetching ? "Loading…" : "No signals available"}
            </span>
          </div>
        )}
        {filtered.length > 0 && (
          <ul className="divide-y divide-panel/60" data-testid="signals-feed">
            {filtered.map((sig: RealSignal) => (
              <li
                key={sig.id}
                className="px-3 py-2 hover:bg-surface/50 transition-colors"
                data-testid="signal-item"
              >
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                      <SignalBadge category={sig.category} />
                      <span className="text-[10px] font-mono text-blue-300 bg-blue-900/30 border border-blue-700/30 px-1 rounded">
                        {sig.symbol}
                      </span>
                    </div>
                    {sig.filingUrl ? (
                      <a
                        href={sig.filingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group inline-flex items-baseline gap-1 text-[11px] leading-snug text-secondary hover:text-emerald-300 transition-colors"
                        data-testid="signal-link"
                      >
                        <span className="underline decoration-dotted underline-offset-2 decoration-subtle group-hover:decoration-emerald-400 line-clamp-2">
                          {sig.headline}
                        </span>
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-[9px] text-muted group-hover:text-emerald-400"
                        >
                          ↗
                        </span>
                      </a>
                    ) : (
                      <span className="block text-[11px] leading-snug text-secondary line-clamp-2">
                        {sig.headline}
                      </span>
                    )}
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className="text-[10px] text-subtle capitalize">{sig.source}</span>
                      <span className="text-[10px] text-divider">·</span>
                      <span className="text-[10px] text-subtle tabular-nums">
                        {relativeTime(sig.filedAt)}
                      </span>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function AnalysisPanel() {
  const dispatch = useAppDispatch();
  const { selectedAsset } = useChannelIn();
  const items = useAppSelector((s) => selectNewsForSymbol(s, selectedAsset));
  const tab = useSignal<Tab>("news");

  const {
    data: fetchedNews,
    isFetching,
    refetch,
  } = useGetNewsBySymbolQuery(
    { symbol: selectedAsset ?? "" },
    {
      skip: !selectedAsset || tab.value !== "news",
    }
  );

  useEffect(() => {
    if (fetchedNews && fetchedNews.length > 0) {
      dispatch(newsBatchReceived(fetchedNews));
    }
  }, [fetchedNews, dispatch]);

  const sentimentCounts = {
    positive: items.filter((i) => i.sentiment === "positive").length,
    negative: items.filter((i) => i.sentiment === "negative").length,
    neutral: items.filter((i) => i.sentiment === "neutral").length,
  };

  return (
    <div className="flex flex-col h-full bg-page text-default" data-testid="analysis-panel">
      {/* Header with tabs */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-panel shrink-0">
        <div className="flex gap-0.5">
          <button
            type="button"
            onClick={() => {
              tab.value = "news";
            }}
            className={`text-xs px-2 py-0.5 rounded transition-colors ${
              tab.value === "news"
                ? "bg-surface text-default border border-muted"
                : "text-subtle hover:text-default border border-transparent"
            }`}
          >
            News
          </button>
          <button
            type="button"
            onClick={() => {
              tab.value = "signals";
            }}
            className={`text-xs px-2 py-0.5 rounded transition-colors ${
              tab.value === "signals"
                ? "bg-surface text-default border border-muted"
                : "text-subtle hover:text-default border border-transparent"
            }`}
          >
            Signals
          </button>
        </div>

        {tab.value === "news" && (
          <>
            {selectedAsset && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-700/40">
                {selectedAsset}
              </span>
            )}
            {items.length > 0 && (
              <div className="flex items-center gap-2 ml-1">
                <span className="text-[10px] text-emerald-400">▲ {sentimentCounts.positive}</span>
                <span className="text-[10px] text-red-400">▼ {sentimentCounts.negative}</span>
                <span className="text-[10px] text-subtle">, {sentimentCounts.neutral}</span>
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => refetch()}
                disabled={isFetching || !selectedAsset}
                className="text-[10px] text-muted hover:text-default transition-colors disabled:opacity-40 px-1 py-0.5 rounded border border-divider hover:border-muted"
              >
                <Glyph g="↺" label="Refresh analysis" />
              </button>
            </div>
          </>
        )}

        {tab.value === "signals" && selectedAsset && (
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-700/40">
            {selectedAsset}
          </span>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {tab.value === "news" && (
          <div className="flex flex-col h-full">
            {!selectedAsset && (
              <div className="flex items-center justify-center h-full">
                <span className="text-[11px] text-subtle">Select an asset to see news</span>
              </div>
            )}

            {selectedAsset && items.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-2 h-full">
                <span className="text-[11px] text-subtle">No news for {selectedAsset} yet</span>
                <button
                  type="button"
                  onClick={() => refetch()}
                  disabled={isFetching}
                  className="text-[10px] text-muted hover:text-default border border-divider hover:border-muted px-2 py-0.5 rounded transition-colors disabled:opacity-40"
                >
                  {isFetching ? "Loading…" : "Fetch now"}
                </button>
              </div>
            )}

            {selectedAsset && items.length > 0 && (
              <ul
                className="divide-y divide-panel/60 overflow-y-auto h-full"
                data-testid="news-feed"
              >
                {items.map((item) => {
                  const s = SENTIMENT_STYLES[item.sentiment];
                  return (
                    <li
                      key={item.id}
                      className="px-3 py-2.5 hover:bg-surface/50 transition-colors"
                      data-testid="news-item"
                    >
                      <div className="flex items-start gap-2">
                        <span
                          aria-hidden="true"
                          className={`text-[9px] leading-4 shrink-0 ${s.badge}`}
                          title={item.sentiment}
                        >
                          {s.glyph}
                        </span>
                        <span className="sr-only">{item.sentiment} sentiment:</span>
                        <div className="flex-1 min-w-0">
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="news-link"
                              title={`Open original article on ${item.source}`}
                              className="group inline-flex items-baseline gap-1 text-[12px] leading-snug text-secondary hover:text-emerald-300 transition-colors line-clamp-2"
                            >
                              <span className="underline decoration-dotted underline-offset-2 decoration-subtle group-hover:decoration-emerald-400">
                                {item.headline}
                              </span>
                              <span
                                aria-hidden="true"
                                className="shrink-0 text-[9px] text-muted group-hover:text-emerald-400"
                              >
                                ↗
                              </span>
                            </a>
                          ) : (
                            <span className="block text-[12px] leading-snug text-secondary line-clamp-2">
                              {item.headline}
                            </span>
                          )}
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            {item.url ? (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[10px] text-muted hover:text-emerald-400 transition-colors"
                              >
                                {item.source}
                              </a>
                            ) : (
                              <span className="text-[10px] text-subtle">{item.source}</span>
                            )}
                            <span className="text-[10px] text-divider">·</span>
                            <span className="text-[10px] text-subtle tabular-nums">
                              {relativeTime(item.publishedAt)}
                            </span>
                            {item.relatedSymbols.length > 0 && (
                              <>
                                <span className="text-[10px] text-divider">·</span>
                                <div className="flex gap-1 flex-wrap">
                                  {item.relatedSymbols.map((ticker) => (
                                    <span
                                      key={ticker}
                                      className="text-[9px] font-mono px-1 py-0 rounded bg-panel text-muted border border-divider/50"
                                    >
                                      {ticker}
                                    </span>
                                  ))}
                                </div>
                              </>
                            )}
                            <span className={`ml-auto text-[10px] font-medium ${s.badge}`}>
                              {SENTIMENT_LABELS[item.sentiment]}
                            </span>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {tab.value === "signals" && <SignalsList symbol={selectedAsset} />}
      </div>
    </div>
  );
}
