import { useSignal } from "@preact/signals-react";
import { useEscapeToClose } from "@veta/frontend/hooks/useEscapeToClose.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { canAccessPanel } from "./dashboard/panelRegistry.ts";
import type { PanelId } from "./DashboardLayout.tsx";
import { PANEL_IDS, PANEL_TITLES, SINGLETON_PANELS, useDashboard } from "./DashboardLayout.tsx";
import { clearDraggedPanelId, setDraggedPanelId } from "./panelDragState.ts";

const PANEL_DESCRIPTIONS: Record<PanelId, string> = {
  "regulatory-reports": "Download RTS 22 style transaction reports for a trading day",
  "fix-sessions": "Live FIX counterparty sessions and recent execution reports",
  "market-calendar": "Upcoming market holidays and early closes for every venue",
  "world-clocks": "Live clocks for major trading market timezones",
  "order-routing-sankey":
    "Sankey diagram showing order flow from strategy through to execution venue",
  "market-ladder": "Live bid/ask ladder for any asset",
  "order-ticket": "Submit buy/sell orders",
  "order-blotter": "Live view of all open orders",
  "child-orders": "Execution slices for the selected parent order",
  "algo-monitor": "Monitor running algo strategies",
  observability: "System events and service health",
  "candle-chart": "OHLCV candlestick price chart",
  "market-depth": "Order book depth visualisation",
  executions: "Filled order history and analytics",
  "decision-log": "Real-time algo reasoning, every slice, fill, and decision",
  "market-match": "Live fill tape: venue, counterparty, liquidity, and impact",
  admin: "Mission Control, system config and user management",
  news: "Live market news with sentiment scoring",
  "news-sources": "Enable or disable news feed sources",
  "order-progress": "Fill progress pies and avg fill rate by strategy",
  "market-heatmap": "Sector treemap heatmap, assets sized by market cap, coloured by % change",
  alerts:
    "System alert log, kill switch events, service outages, order rejections and heartbeat loss",
  "option-pricing": "Black-Scholes European option pricing, theoretical price and full Greeks",
  "scenario-matrix": "Spot/vol shock scenario matrix with Monte Carlo distribution",
  "trade-recommendation":
    "Rule-based option trade recommendations, scored signals with reason codes",
  "market-data-sources": "Configure per-symbol market data sources, synthetic or Alpha Vantage",
  "market-feed-control": "Global feed pause/resume, market hours, and per-symbol source overview",
  "research-radar": "Signal Radar, all symbols scored by the intelligence pipeline",
  "instrument-analysis": "Per-symbol deep-dive, features, signal gauge, and backtest replay",
  "signal-explainability": "Factor waterfall, how each feature drives the signal score",
  "service-health": "Live health grid for all backend services, status, version, and latency",
  "throughput-gauges": "Pipeline throughput metrics, orders/min, fills/min, and fill rate",
  "algo-leaderboard": "Strategy performance leaderboard, fill rate and slippage per algo",
  "load-test": "Admin-only bulk order injector, stress-test the pipeline",
  "load-gen":
    "Admin/oncall sustained load generator, toggle on/off, configurable rate, auto-stop safety cap",
  "llm-subsystem": "LLM Advisory Subsystem operator controls, arm/disarm the advisory engine",
  "greeks-surface": "Delta, gamma, theta, and vega across the strike surface for any expiry",
  "vol-profile": "EWMA volatility trend with rolling baseline, auto-refreshes every 60s",
  "estate-overview":
    "Unified estate command centre, service health, throughput, event timeline, and alert feed",
  "yield-curve": "Nelson-Siegel spot yield curve with forward rates and bond pricing",
  "price-fan": "GBM Monte Carlo forward price projection fan chart",
  "demo-day": "One-click trading day simulator, inject realistic mixed-strategy orders",
  "spread-analysis": "G-spread, Z-spread and OAS for corporate bonds vs the government curve",
  "duration-ladder": "Portfolio DV01 key-rate attribution by tenor bucket, stacked bar chart",
  "rate-option-pricing":
    "Black-76 swaptions, caps, floors and bond options, single or as strategies, on Black or normal vol, with a SABR smile, Greeks and expiry P&L",
  "rates-book":
    "Price and book swaps, swaptions, caps, floors and bond options; blotter and positions with DV01, vega and P&L",
  "rates-rfq":
    "Ask up to five dealers for two-way quotes on a rates product, then hit, lift, counter or pass; the desk answers client RFQs",
  "desk-chat":
    "Chat with traders, sales and clients; axes, price requests that become RFQs, and a compliance record",
  "vol-surface": "Implied vol heatmap (5 expiries × 9 strikes), click to prefill Option Pricing",
  "basket-order":
    "Multi-leg basket order builder, set target notional, assign weights, and submit all legs at once",
  "client-rfq": "Submit RFQs and track quotes from the sales desk",
  "sales-workbench": "Review client RFQs, route to pricing, apply markup, confirm to client",
  "product-builder": "Build multi-leg structured products with equity, bond, and option legs",
  "product-book": "Browse issued products and initiate client sales via RFQ",
  "session-replay": "Record and replay user sessions for training and audit",
  "risk-dashboard": "Firm-wide position and P&L monitor, every trader's book in one view",
  "my-positions": "Your open positions with live mark-to-market P&L",
  "symbol-search": "Search by symbol, RIC, BBG ticker, ISIN, or paste a Bloomberg trade",
  "dev-tools": "UAT debugging, fire test alerts, inject trades, manage mute rules",
  "data-depth": "Per-symbol data depth, sortable list with candle counts and span days",
  scenarios: "Save and replay a deterministic trading scenario, same seed, same fills",
  "platform-status": "Last 24h: services, alerts, tickets. Raise a ticket from here.",
};

export function ComponentPicker() {
  const open = useSignal(false);
  useEscapeToClose(open);
  const { activePanelIds, addPanel } = useDashboard();
  const user = useAppSelector((s) => s.auth.user);
  const tradingStyle = useAppSelector((s) => s.auth.limits?.trading_style);

  const visiblePanelIds = PANEL_IDS.filter((id) => canAccessPanel(id, user?.role, tradingStyle));

  return (
    <div data-testid="component-picker" className="relative">
      <button
        type="button"
        onClick={() => {
          open.value = !open.value;
        }}
        title="Add a panel to the workspace"
        aria-haspopup="true"
        aria-expanded={open.value}
        className="flex items-center gap-1 text-xs text-label hover:text-secondary transition-colors px-1.5 py-0.5 rounded border border-divider hover:border-muted"
      >
        <span className="text-sm leading-none" aria-hidden="true">
          ⊞
        </span>
        Add Panel
      </button>

      {open.value && (
        <>
          <button
            type="button"
            aria-label="Close panel picker"
            data-testid="component-picker-close-btn"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => {
              open.value = false;
            }}
          />

          <div className="absolute left-0 top-8 z-20 w-60 bg-surface border border-divider rounded shadow-xl text-xs">
            <div className="px-3 py-2 border-b border-divider font-semibold text-default uppercase tracking-wider text-[10px]">
              Add Panel
            </div>
            <ul className="py-1">
              {visiblePanelIds.map((id: PanelId) => {
                const isSingleton = SINGLETON_PANELS.has(id);
                const alreadyOpen = activePanelIds.has(id);
                const disabled = isSingleton && alreadyOpen;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      disabled={disabled}
                      draggable={!disabled}
                      data-testid={`add-panel-${id}`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/panel-id", id);
                        e.dataTransfer.effectAllowed = "copy";
                        setDraggedPanelId(id);
                        open.value = false;
                      }}
                      onDragEnd={() => clearDraggedPanelId()}
                      onClick={() => {
                        addPanel(id);
                        open.value = false;
                      }}
                      title={
                        disabled ? `${PANEL_TITLES[id]} is already open` : PANEL_DESCRIPTIONS[id]
                      }
                      className={`w-full flex items-center justify-between px-3 py-2 transition-colors text-left gap-3 ${
                        disabled ? "opacity-40 cursor-not-allowed" : "hover:bg-panel cursor-pointer"
                      }`}
                    >
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`font-medium ${disabled ? "text-muted" : "text-secondary"}`}
                        >
                          {PANEL_TITLES[id]}
                          {id === "admin" && (
                            <span className="ml-1 text-[9px] text-orange-400">mission control</span>
                          )}
                        </span>
                        <span className="text-subtle text-[10px] truncate max-md:whitespace-normal">
                          {PANEL_DESCRIPTIONS[id]}
                        </span>
                      </div>
                      {!disabled && (
                        <span className="text-muted shrink-0 text-[10px]" title="Drag to place">
                          ⠿
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
