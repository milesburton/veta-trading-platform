import type { AuthRole } from "@veta/frontend/auth/rbac.ts";
import type { TradingStyle } from "@veta/frontend/store/authSlice.ts";
import type { ChannelNumber } from "@veta/frontend/store/channelsSlice.ts";

export type { ChannelNumber, TradingStyle };

export const CHANNEL_COLOURS: Record<ChannelNumber, { hex: string; tw: string; label: string }> = {
  1: { hex: "#3b82f6", tw: "blue", label: "Blue" },
  2: { hex: "#22c55e", tw: "green", label: "Green" },
  3: { hex: "#eab308", tw: "yellow", label: "Yellow" },
  4: { hex: "#ef4444", tw: "red", label: "Red" },
  5: { hex: "#a855f7", tw: "purple", label: "Purple" },
  6: { hex: "#f97316", tw: "orange", label: "Orange" },
};

export const PANEL_IDS = [
  "market-ladder",
  "order-ticket",
  "order-blotter",
  "child-orders",
  "algo-monitor",
  "observability",
  "candle-chart",
  "market-depth",
  "executions",
  "decision-log",
  "market-match",
  "admin",
  "news",
  "news-sources",
  "order-progress",
  "market-heatmap",
  "alerts",
  "option-pricing",
  "scenario-matrix",
  "trade-recommendation",
  "market-data-sources",
  "market-feed-control",
  "research-radar",
  "instrument-analysis",
  "signal-explainability",
  "service-health",
  "throughput-gauges",
  "algo-leaderboard",
  "load-test",
  "load-gen",
  "llm-subsystem",
  "greeks-surface",
  "vol-profile",
  "estate-overview",
  "yield-curve",
  "price-fan",
  "demo-day",
  "spread-analysis",
  "duration-ladder",
  "rate-option-pricing",
  "rates-book",
  "rates-rfq",
  "desk-chat",
  "vol-surface",
  "basket-order",
  "client-rfq",
  "sales-workbench",
  "product-builder",
  "product-book",
  "session-replay",
  "risk-dashboard",
  "my-positions",
  "symbol-search",
  "dev-tools",
  "data-depth",
  "scenarios",
  "platform-status",
  "order-routing-sankey",
  "world-clocks",
  "market-calendar",
  "fix-sessions",
  "regulatory-reports",
] as const;

export type PanelId = (typeof PANEL_IDS)[number];

export const PANEL_TITLES: Record<PanelId, string> = {
  "regulatory-reports": "Regulatory Reports",
  "fix-sessions": "FIX Sessions",
  "market-calendar": "Market Calendar (holidays)",
  "world-clocks": "World Clocks",
  "order-routing-sankey": "Order Routing Flow",
  "market-ladder": "Market Ladder (live quotes)",
  "order-ticket": "Order Ticket (place trades)",
  "order-blotter": "Orders (active & filled)",
  "child-orders": "Child Orders (executions)",
  "algo-monitor": "Algo Monitor (strategy status)",
  observability: "Observability (system health)",
  "candle-chart": "Price Chart (OHLC history)",
  "market-depth": "Market Depth (bid/ask book)",
  executions: "Executions (trade fills)",
  "decision-log": "Decision Log (algo audit trail)",
  "market-match": "Market Match (trade tape)",
  admin: "Mission Control (system config)",
  news: "News & Signals (market analysis)",
  "news-sources": "News Sources (mission control)",
  "order-progress": "Order Progress (fill tracker)",
  "market-heatmap": "Market Heatmap (sector view)",
  alerts: "Alerts (system notifications)",
  "option-pricing": "Option Pricing (Black-Scholes)",
  "scenario-matrix": "Scenario Matrix (spot/vol shocks)",
  "trade-recommendation": "Trade Recommendations (signal-driven)",
  "market-data-sources": "Market Data Sources (provider config)",
  "market-feed-control": "Market Feed Control (feed health)",
  "research-radar": "Signal Radar (market intelligence)",
  "instrument-analysis": "Instrument Analysis (feature deep-dive)",
  "signal-explainability": "Signal Explainability (factor breakdown)",
  "service-health": "Service Health (system status)",
  "throughput-gauges": "Throughput (pipeline metrics)",
  "algo-leaderboard": "Algo Leaderboard (strategy performance)",
  "load-test": "Load Test (bulk order injection)",
  "load-gen": "Load Generator (sustained synthetic load)",
  "llm-subsystem": "LLM Advisory Subsystem (operator controls)",
  "greeks-surface": "Greeks Surface (strike profile)",
  "vol-profile": "Volatility Profile (EWMA trend)",
  "estate-overview": "Estate Overview (command centre)",
  "yield-curve": "Yield Curve (Nelson-Siegel)",
  "price-fan": "Price Fan (GBM projection)",
  "demo-day": "Demo Day (simulate trading session)",
  "spread-analysis": "Spread Analysis (G/Z/OAS)",
  "duration-ladder": "Duration Ladder (DV01 by tenor)",
  "rate-option-pricing": "Rate Options (Black-76)",
  "rates-book": "Rates Book (swaps & options)",
  "rates-rfq": "Rates RFQ (multi-dealer)",
  "desk-chat": "Desk Chat",
  "vol-surface": "Vol Surface (implied vol smile)",
  "basket-order": "Basket Order (multi-leg)",
  "client-rfq": "Client RFQ (request for quote)",
  "sales-workbench": "Sales Workbench (RFQ routing)",
  "product-builder": "Product Builder (structured products)",
  "product-book": "Product Book (issued products)",
  "session-replay": "Session Replay",
  "risk-dashboard": "Risk Dashboard (firm-wide P&L)",
  "my-positions": "My Positions (live book)",
  "symbol-search": "Symbol Search (find instruments)",
  "dev-tools": "Dev Tools (admin debugging)",
  "data-depth": "Market Data Depth (per-symbol history)",
  scenarios: "Scenarios (deterministic replay)",
  "platform-status": "Platform Status (CI/CD, alerts, bugs)",
};

export const PANEL_DESCRIPTIONS: Record<PanelId, string> = {
  "regulatory-reports": "Download RTS 22 style transaction reports for a trading day",
  "fix-sessions": "Live FIX counterparty sessions and recent execution reports",
  "market-calendar": "Upcoming market holidays and early closes for every venue",
  "world-clocks": "Live clocks for major trading market timezones",
  "order-routing-sankey":
    "Sankey diagram showing order flow from strategy through to execution venue",
  "market-ladder":
    "Live asset quotes, click a row to select and broadcast the symbol to linked panels",
  "order-ticket":
    "Submit buy/sell orders, receives the selected symbol from a linked Market Ladder",
  "order-blotter": "History of submitted orders with status, fill price, and P&L",
  "child-orders":
    "Child execution slices for a selected parent order, link to an Order Blotter channel to auto-select. Click a slice to broadcast it to a linked Decision Log.",
  "algo-monitor": "Monitor running algorithmic strategies and their real-time state",
  observability: "System health metrics, latency, throughput, and service status",
  "candle-chart":
    "OHLC candlestick chart with volume, receives the selected symbol from a linked panel",
  "market-depth": "Level 2 order book, bid/ask depth ladder for the selected symbol",
  executions: "Real-time trade execution feed, fills, partial fills, and rejections",
  "decision-log": "Audit trail of algo decision events, signals, triggers, and reasoning",
  "market-match": "Live matched trade tape, recent prints for the selected symbol",
  admin: "Mission Control, system configuration and user management",
  news: "Live market news with sentiment scoring, signals for algo strategies",
  "news-sources":
    "Enable or disable news feed sources for the aggregator service, mission control only",
  "order-progress":
    "Pie charts showing fill progress per active order, plus avg fill rate by strategy",
  "market-heatmap":
    "Sector treemap heatmap, all assets sized by market cap, coloured by % price change. Click a tile to broadcast the symbol.",
  alerts:
    "System alert log, kill switch events, service outages, order rejections and algo heartbeat loss",
  "option-pricing":
    "Black-Scholes European option pricing, theoretical price and full Greeks for calls and puts",
  "scenario-matrix":
    "Spot/vol shock scenario matrix with Monte Carlo distribution, visualise option P&L across market conditions",
  "trade-recommendation":
    "Rule-based option trade recommendations, scored signals with reason codes for all strikes and expiries",
  "market-data-sources":
    "Configure per-symbol market data sources, switch symbols between synthetic GBM and real-world Alpha Vantage prices",
  "market-feed-control":
    "Feed health and market context, global Alpha Vantage pause/resume, exchange market hours, and symbol source overview",
  "research-radar":
    "Signal Radar, all symbols scored by the intelligence pipeline, sized by confidence",
  "instrument-analysis":
    "Per-symbol deep-dive, 7 feature bars, live signal gauge, news timeline, and backtest replay overlay",
  "signal-explainability":
    "Factor contribution waterfall, how each feature drives the current signal score for the selected symbol",
  "service-health":
    "Live health grid for all backend services, status, version, and last-checked age for each service",
  "throughput-gauges":
    "Pipeline throughput metrics, orders/min, fills/min, fill rate, and active strategies from live order flow",
  "algo-leaderboard":
    "Strategy performance leaderboard, fill rate, average slippage, and total filled quantity per algo in the last 5 minutes",
  "load-test":
    "Admin-only bulk order injector, submit configurable volumes of synthetic orders to stress-test the pipeline",
  "load-gen":
    "Admin/oncall sustained load generator, toggle on/off, configurable rate (orders/sec), realistic strategy mix, auto-stop safety cap",
  "llm-subsystem":
    "LLM Advisory Subsystem operator controls, arm/disarm the advisory engine, set trigger mode, and start the worker",
  "greeks-surface":
    "Delta, gamma, theta, and vega across the strike surface, visualise Greeks vs moneyness for any symbol and expiry",
  "vol-profile":
    "EWMA volatility trend (λ=0.94) with rolling baseline, auto-refreshes every 60s to track realised vol evolution",
  "estate-overview":
    "Unified estate command centre, service health chips, throughput gauges, 5-minute event timeline, and live alert feed in one panel",
  "yield-curve":
    "Nelson-Siegel spot yield curve with implied forward rates and bond pricing (price, duration, convexity, DV01)",
  "price-fan":
    "Forward price projection fan chart, GBM Monte Carlo confidence bands (p5/p25/p50/p75/p95) for any equity",
  "demo-day":
    "One-click trading day simulator, injects a realistic wave of mixed-strategy orders across all assets to demonstrate the full pipeline in action",
  "spread-analysis":
    "Credit spread analysis, G-spread, Z-spread, and OAS for corporate bonds relative to the Nelson-Siegel government curve",
  "rate-option-pricing":
    "Interest rate option pricer, Black-76 swaptions, caps, floors and bond options off the Nelson-Siegel curve, single options or multi-leg strategies (straddles, strangles, spreads, collars, risk reversals, butterflies, condors, ratio spreads, custom legs), on Black or normal (Bachelier) vol, with an optional SABR vol smile, Greeks, curve DV01 and expiry P&L",
  "rates-book":
    "Rates trading book, price and book OIS swaps, swaptions, caps, floors, bond options and option strategies on SOFR, SONIA and €STR, with an optional delta hedge, a trade blotter and positions re-marked for time with PV, P&L, delta, DV01, vega and theta by book",
  "rates-rfq":
    "Multi-dealer request for quote on rates products: send a swap, swaption, cap, floor, bond option or strategy to a panel of up to five dealers on a premium, Black vol, normal vol or swap rate basis, watch two-way quotes stream in, then hit, lift, counter or pass before it expires; the VETA desk quotes client RFQs from its own blotter, and a fill books the trade and its delta hedge into the rates book",
  "desk-chat":
    "Chat between traders, sales and clients: 1:1 and group conversations and a thread on every client RFQ, with who is online, unread counts and read receipts; the desk posts axes, a message such as 1y5y payer 100m vs 4.00? becomes a price request that goes to the dealers as an RFQ, and compliance searches, exports and verifies the append-only, hash-chained record",
  "duration-ladder":
    "Portfolio DV01 attribution ladder, key-rate duration contribution by tenor bucket for a multi-bond fixed income portfolio",
  "vol-surface":
    "Implied volatility surface heatmap, SABR-inspired smile across 5 expiries and 9 strikes; click a cell to prefill the Option Pricing panel",
  "basket-order":
    "Multi-leg basket order builder, set target notional, assign weights per symbol, snap quantities to lot size, and submit all legs as individual orders in one click",
  "client-rfq":
    "Submit and track requests for quote, view indicative prices, confirm or reject dealer quotes",
  "sales-workbench":
    "Review incoming client RFQs, route to pricing, apply markup, and send quotes to clients",
  "product-builder":
    "Build structured products, add equity, bond, and option legs with weights, structure, and issue to the client catalogue",
  "product-book":
    "Browse and manage structured products, view all products by state, request quotes, and track sales",
  "session-replay": "Record and replay user sessions for training and audit",
  "risk-dashboard": "Firm-wide position and P&L monitor, every trader's book in one view",
  "my-positions": "Your open positions with live mark-to-market P&L",
  "symbol-search": "Search by symbol, RIC, BBG ticker, ISIN, or paste a Bloomberg trade",
  "dev-tools":
    "Admin debugging toolkit, fire test alerts (all severities), inject demo trades, run load tests, manage mute rules, and inspect connection state",
  "data-depth":
    "Per-symbol market data depth, sortable list of all tracked symbols with candle count, span days, and warning thresholds",
  scenarios:
    "Save and replay deterministic trading scenarios, same seed reproduces the same fills, so an algo regression is visible immediately",
  "platform-status":
    "Last 24h roll-up: service availability, alert counts, user tickets, and last critical event. Raise-ticket button notifies Support and creates GitHub issues when configured. Drives the daily Support summary at 09:00 UTC.",
};

export const SINGLETON_PANELS: ReadonlySet<PanelId> = new Set([
  "order-ticket",
  "order-blotter",
  "observability",
  "executions",
  "admin",
  "news-sources",
  "alerts",
  "market-data-sources",
  "market-feed-control",
  "service-health",
  "throughput-gauges",
  "algo-leaderboard",
  "load-test",
  "load-gen",
  "llm-subsystem",
  "demo-day",
  "client-rfq",
  "sales-workbench",
  "product-builder",
  "product-book",
  "session-replay",
  "risk-dashboard",
  "my-positions",
  "symbol-search",
  "dev-tools",
  "data-depth",
  "platform-status",
]);

export interface TabChannelConfig {
  panelType: PanelId;
  outgoing?: ChannelNumber;
  incoming?: ChannelNumber;
  pinned?: boolean;
  /** Per-tab panel settings, saved with the workspace (e.g. the ladder's view type). */
  settings?: Record<string, string>;
}

export const PANEL_CHANNEL_CAPS: Record<PanelId, { out: boolean; in: boolean }> = {
  "regulatory-reports": { out: false, in: false },
  "fix-sessions": { out: false, in: false },
  "market-calendar": { out: false, in: false },
  "world-clocks": { out: false, in: false },
  "order-routing-sankey": { out: false, in: false },
  "market-ladder": { out: true, in: false },
  "order-ticket": { out: false, in: true },
  "candle-chart": { out: false, in: true },
  "market-depth": { out: false, in: true },
  "order-blotter": { out: true, in: false },
  "child-orders": { out: true, in: true },
  "algo-monitor": { out: false, in: true },
  observability: { out: false, in: false },
  executions: { out: false, in: true },
  "decision-log": { out: false, in: true },
  "market-match": { out: false, in: true },
  admin: { out: false, in: false },
  news: { out: false, in: true },
  "news-sources": { out: false, in: false },
  "order-progress": { out: false, in: true },
  "market-heatmap": { out: true, in: false },
  alerts: { out: false, in: false },
  "option-pricing": { out: true, in: true },
  "scenario-matrix": { out: false, in: true },
  "trade-recommendation": { out: false, in: true },
  "market-data-sources": { out: false, in: false },
  "market-feed-control": { out: false, in: false },
  "research-radar": { out: true, in: false },
  "instrument-analysis": { out: false, in: true },
  "signal-explainability": { out: false, in: true },
  "service-health": { out: false, in: false },
  "throughput-gauges": { out: false, in: false },
  "algo-leaderboard": { out: false, in: false },
  "load-test": { out: false, in: false },
  "load-gen": { out: false, in: false },
  "llm-subsystem": { out: false, in: false },
  "greeks-surface": { out: false, in: true },
  "vol-profile": { out: false, in: true },
  "estate-overview": { out: false, in: false },
  "yield-curve": { out: false, in: false },
  "price-fan": { out: false, in: true },
  "demo-day": { out: false, in: false },
  "spread-analysis": { out: false, in: false },
  "duration-ladder": { out: false, in: false },
  "rate-option-pricing": { out: false, in: false },
  "rates-book": { out: false, in: false },
  "rates-rfq": { out: false, in: false },
  "desk-chat": { out: false, in: false },
  "vol-surface": { out: false, in: true },
  "basket-order": { out: false, in: false },
  "client-rfq": { out: false, in: false },
  "sales-workbench": { out: false, in: false },
  "product-builder": { out: false, in: false },
  "product-book": { out: false, in: false },
  "session-replay": { out: false, in: false },
  "risk-dashboard": { out: false, in: false },
  "my-positions": { out: false, in: false },
  "symbol-search": { out: true, in: false },
  "dev-tools": { out: false, in: false },
  "data-depth": { out: false, in: false },
  scenarios: { out: false, in: false },
  "platform-status": { out: false, in: false },
};

const ALL_READ_ROLES: AuthRole[] = [
  "trader",
  "desk-head",
  "risk-manager",
  "admin",
  "compliance",
  "sales",
  "oncall",
  "external-client",
  "viewer",
];

const DESK_ROLES: AuthRole[] = ["trader", "desk-head", "risk-manager", "admin", "compliance"];

export const PANEL_PERMISSIONS: Record<PanelId, ReadonlySet<AuthRole>> = {
  "regulatory-reports": new Set<AuthRole>(["compliance", "admin"]),
  "fix-sessions": new Set<AuthRole>(["risk-manager", "compliance", "oncall", "admin"]),
  "market-calendar": new Set<AuthRole>(ALL_READ_ROLES),
  "world-clocks": new Set<AuthRole>(ALL_READ_ROLES),
  "order-routing-sankey": new Set<AuthRole>(ALL_READ_ROLES),
  "market-ladder": new Set<AuthRole>(ALL_READ_ROLES),
  "order-ticket": new Set<AuthRole>(["trader"]),
  "order-blotter": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
  ]),
  "child-orders": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
  ]),
  "algo-monitor": new Set<AuthRole>(["trader", "desk-head", "risk-manager", "admin", "compliance"]),
  observability: new Set<AuthRole>(ALL_READ_ROLES),
  "candle-chart": new Set<AuthRole>(ALL_READ_ROLES),
  "market-depth": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
  ]),
  executions: new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
  ]),
  "decision-log": new Set<AuthRole>(["trader", "desk-head", "risk-manager", "admin", "compliance"]),
  "market-match": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
  ]),
  admin: new Set<AuthRole>(["admin"]),
  news: new Set<AuthRole>(ALL_READ_ROLES),
  "news-sources": new Set<AuthRole>(["admin"]),
  "order-progress": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
  ]),
  "market-heatmap": new Set<AuthRole>(ALL_READ_ROLES),
  alerts: new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
  ]),
  "option-pricing": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "scenario-matrix": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "trade-recommendation": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
  ]),
  "market-data-sources": new Set<AuthRole>(["admin"]),
  "market-feed-control": new Set<AuthRole>(["admin"]),
  "research-radar": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "instrument-analysis": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "signal-explainability": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
  ]),
  "service-health": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
  ]),
  "throughput-gauges": new Set<AuthRole>(["desk-head", "risk-manager", "admin", "compliance"]),
  "algo-leaderboard": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
  ]),
  "load-test": new Set<AuthRole>(["admin"]),
  "load-gen": new Set<AuthRole>(["admin", "oncall"]),
  "llm-subsystem": new Set<AuthRole>(["admin"]),
  "greeks-surface": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "vol-profile": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "estate-overview": new Set<AuthRole>(["desk-head", "risk-manager", "admin", "compliance"]),
  "yield-curve": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "price-fan": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "demo-day": new Set<AuthRole>(["admin"]),
  "spread-analysis": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "rate-option-pricing": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "rates-book": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
  ]),
  "rates-rfq": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
    "external-client",
  ]),
  "desk-chat": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "viewer",
    "external-client",
  ]),
  "duration-ladder": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "vol-surface": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "viewer",
  ]),
  "basket-order": new Set<AuthRole>(["trader"]),
  "client-rfq": new Set<AuthRole>(["external-client"]),
  "sales-workbench": new Set<AuthRole>(["sales"]),
  "product-builder": new Set<AuthRole>(["sales", "admin"]),
  "product-book": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "sales",
    "external-client",
  ]),
  "session-replay": new Set<AuthRole>(["admin", "compliance", "risk-manager"]),
  "risk-dashboard": new Set<AuthRole>(["desk-head", "risk-manager", "admin", "compliance"]),
  "my-positions": new Set<AuthRole>(["trader", "desk-head", "risk-manager", "admin", "compliance"]),
  "symbol-search": new Set<AuthRole>([
    "trader",
    "desk-head",
    "risk-manager",
    "admin",
    "compliance",
    "sales",
    "external-client",
    "viewer",
  ]),
  "dev-tools": new Set<AuthRole>(["admin"]),
  "data-depth": new Set<AuthRole>(DESK_ROLES),
  scenarios: new Set<AuthRole>(["trader", "admin"]),
  "platform-status": new Set<AuthRole>(["admin", "oncall"]),
};

const ONCALL_EXCLUDED_PANELS: ReadonlySet<PanelId> = new Set<PanelId>([
  "admin",
  "news-sources",
  "market-data-sources",
  "market-feed-control",
  "load-test",
  "llm-subsystem",
  "demo-day",
  "dev-tools",
]);

// oxlint-disable-next-line unicorn/no-array-for-each -- project preference is functional/forEach over for-of for mutating sets
(Object.entries(PANEL_PERMISSIONS) as [PanelId, Set<AuthRole>][])
  .filter(([panelId, roles]) => !ONCALL_EXCLUDED_PANELS.has(panelId) && roles.has("admin"))
  .forEach(([, roles]) => {
    roles.add("oncall");
  });

// fallow-ignore-next-line unused-export
export const PANEL_TRADING_STYLES: Partial<Record<PanelId, ReadonlySet<TradingStyle>>> = {
  "order-ticket": new Set<TradingStyle>([
    "high_touch",
    "fx_electronic",
    "derivatives_high_touch",
    "fi_voice",
    "commodities_voice",
  ]),
  "basket-order": new Set<TradingStyle>(["high_touch"]),
  "algo-monitor": new Set<TradingStyle>([
    "low_touch",
    "fx_electronic",
    "derivatives_low_touch",
    "oversight",
  ]),
  "algo-leaderboard": new Set<TradingStyle>([
    "low_touch",
    "fx_electronic",
    "derivatives_low_touch",
    "oversight",
  ]),
  "decision-log": new Set<TradingStyle>([
    "low_touch",
    "fx_electronic",
    "derivatives_low_touch",
    "oversight",
  ]),
  "yield-curve": new Set<TradingStyle>(["fi_voice", "oversight"]),
  "duration-ladder": new Set<TradingStyle>(["fi_voice", "oversight"]),
  "rate-option-pricing": new Set<TradingStyle>(["fi_voice", "oversight"]),
  "rates-book": new Set<TradingStyle>(["fi_voice", "oversight"]),
  "spread-analysis": new Set<TradingStyle>(["fi_voice", "oversight"]),
  "price-fan": new Set<TradingStyle>(["fi_voice", "commodities_voice", "oversight"]),
  "vol-surface": new Set<TradingStyle>([
    "derivatives_high_touch",
    "derivatives_low_touch",
    "fi_voice",
    "oversight",
  ]),
  "greeks-surface": new Set<TradingStyle>([
    "derivatives_high_touch",
    "derivatives_low_touch",
    "oversight",
  ]),
  "option-pricing": new Set<TradingStyle>([
    "derivatives_high_touch",
    "derivatives_low_touch",
    "oversight",
  ]),
  "scenario-matrix": new Set<TradingStyle>([
    "derivatives_high_touch",
    "derivatives_low_touch",
    "oversight",
  ]),
  "vol-profile": new Set<TradingStyle>([
    "derivatives_high_touch",
    "derivatives_low_touch",
    "oversight",
  ]),
};

export function canAccessPanel(
  panelId: PanelId,
  role: AuthRole | undefined,
  tradingStyle?: TradingStyle
): boolean {
  if (!role) return false;
  const allowedRoles = PANEL_PERMISSIONS[panelId];
  if (!allowedRoles?.has(role)) return false;

  if (role === "trader") {
    const styleRestriction = PANEL_TRADING_STYLES[panelId];
    if (styleRestriction) {
      if (!tradingStyle) return false;
      if (!styleRestriction.has(tradingStyle)) return false;
    }
  }

  return true;
}
