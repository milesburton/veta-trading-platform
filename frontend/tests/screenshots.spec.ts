import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, test } from "@playwright/test";
import {
  MOCK_RATE_OPTION_NORMAL_RESPONSE,
  MOCK_RATE_OPTION_SMILE_STRATEGY_RESPONSE,
} from "./helpers/constants.ts";
import {
  type AssetDef,
  DEFAULT_ADMIN,
  DERIVATIVES_TRADER,
  DERIVATIVES_TRADER_LIMITS,
  freezeMockClock,
  GatewayMock,
  MOCK_BOND_PRICE_RESPONSE,
  MOCK_DURATION_LADDER_RESPONSE,
  MOCK_SPREAD_ANALYSIS_RESPONSE,
  MOCK_VOL_SURFACE_RESPONSE,
  unfreezeMockClock,
} from "./helpers/GatewayMock.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";
import { findErrorMarkers } from "./helpers/screenshotGuard.ts";

// Wednesday 10 June 2026, 14:30 UTC: US and European markets open. Freezing the
// browser and mock clocks makes captures identical run to run, so the PR
// screenshot job only reports real changes.
const FIXED_NOW = Date.UTC(2026, 5, 10, 14, 30);

test.beforeEach(async ({ page }) => {
  freezeMockClock(FIXED_NOW);
  await page.clock.setFixedTime(FIXED_NOW);
});

test.afterEach(() => {
  unfreezeMockClock();
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== "passed") return;
  const markers = await findErrorMarkers(page);
  if (markers.length > 0) {
    throw new Error(
      `Screenshot captured a visibly errored UI (${markers.join(", ")}). ` +
        `Refusing to publish ${testInfo.title}.`
    );
  }
});

const OUT_DIR = path.resolve(fileURLToPath(import.meta.url), "../../../docs/screenshots");

test.setTimeout(60_000);

const MARKET_ASSETS: AssetDef[] = [
  {
    symbol: "AAPL",
    name: "Apple Inc.",
    sector: "Technology",
    exchange: "NASDAQ",
    marketCapB: 3000,
    beta: 1.2,
    peRatio: 32.1,
    dividendYield: 0.005,
  },
  {
    symbol: "MSFT",
    name: "Microsoft Corp.",
    sector: "Technology",
    exchange: "NASDAQ",
    marketCapB: 2800,
    beta: 0.9,
    peRatio: 35.4,
    dividendYield: 0.008,
  },
  {
    symbol: "NVDA",
    name: "NVIDIA Corp.",
    sector: "Technology",
    exchange: "NASDAQ",
    marketCapB: 2200,
    beta: 1.8,
    peRatio: 65.2,
    dividendYield: 0,
  },
  {
    symbol: "GOOGL",
    name: "Alphabet Inc.",
    sector: "Technology",
    exchange: "NASDAQ",
    marketCapB: 1800,
    beta: 1.1,
    peRatio: 24.8,
    dividendYield: 0,
  },
  {
    symbol: "AMZN",
    name: "Amazon.com Inc.",
    sector: "Consumer Discretionary",
    exchange: "NASDAQ",
    marketCapB: 1900,
    beta: 1.3,
    peRatio: 58.7,
    dividendYield: 0,
  },
  {
    symbol: "META",
    name: "Meta Platforms",
    sector: "Technology",
    exchange: "NASDAQ",
    marketCapB: 1200,
    beta: 1.3,
    peRatio: 28.3,
    dividendYield: 0.004,
  },
  {
    symbol: "JPM",
    name: "JPMorgan Chase",
    sector: "Financials",
    exchange: "NYSE",
    marketCapB: 580,
    beta: 1.1,
    peRatio: 12.1,
    dividendYield: 0.022,
  },
  {
    symbol: "BAC",
    name: "Bank of America",
    sector: "Financials",
    exchange: "NYSE",
    marketCapB: 290,
    beta: 1.4,
    peRatio: 10.8,
    dividendYield: 0.026,
  },
  {
    symbol: "GS",
    name: "Goldman Sachs",
    sector: "Financials",
    exchange: "NYSE",
    marketCapB: 140,
    beta: 1.5,
    peRatio: 15.2,
    dividendYield: 0.021,
  },
  {
    symbol: "JNJ",
    name: "Johnson & Johnson",
    sector: "Healthcare",
    exchange: "NYSE",
    marketCapB: 420,
    beta: 0.6,
    peRatio: 17.5,
    dividendYield: 0.029,
  },
  {
    symbol: "UNH",
    name: "UnitedHealth Group",
    sector: "Healthcare",
    exchange: "NYSE",
    marketCapB: 470,
    beta: 0.7,
    peRatio: 21.3,
    dividendYield: 0.014,
  },
  {
    symbol: "XOM",
    name: "ExxonMobil",
    sector: "Energy",
    exchange: "NYSE",
    marketCapB: 480,
    beta: 1.1,
    peRatio: 13.4,
    dividendYield: 0.033,
  },
  {
    symbol: "CVX",
    name: "Chevron Corp.",
    sector: "Energy",
    exchange: "NYSE",
    marketCapB: 290,
    beta: 1.0,
    peRatio: 14.1,
    dividendYield: 0.038,
  },
  {
    symbol: "TSLA",
    name: "Tesla Inc.",
    sector: "Consumer Discretionary",
    exchange: "NASDAQ",
    marketCapB: 780,
    beta: 2.1,
    peRatio: 72.5,
    dividendYield: 0,
  },
  {
    symbol: "V",
    name: "Visa Inc.",
    sector: "Financials",
    exchange: "NYSE",
    marketCapB: 550,
    beta: 0.9,
    peRatio: 30.2,
    dividendYield: 0.007,
  },
];

const PRICES: Record<string, number> = {
  AAPL: 192.34,
  MSFT: 418.67,
  NVDA: 889.12,
  GOOGL: 176.89,
  AMZN: 228.45,
  META: 518.9,
  JPM: 201.23,
  BAC: 39.45,
  GS: 458.7,
  JNJ: 159.82,
  UNH: 532.1,
  XOM: 114.56,
  CVX: 161.3,
  TSLA: 178.45,
  V: 289.67,
};

const SESSION_OPEN: Record<string, number> = {
  AAPL: 189.5,
  MSFT: 421.0,
  NVDA: 876.4,
  GOOGL: 175.25,
  AMZN: 224.8,
  META: 512.3,
  JPM: 198.4,
  BAC: 40.1,
  GS: 452.1,
  JNJ: 162.3,
  UNH: 528.7,
  XOM: 112.4,
  CVX: 158.9,
  TSLA: 182.1,
  V: 287.5,
};

const VOLUMES: Record<string, number> = {
  AAPL: 2_400_000,
  MSFT: 1_800_000,
  NVDA: 3_200_000,
  GOOGL: 1_100_000,
  AMZN: 900_000,
  META: 1_500_000,
  JPM: 800_000,
  BAC: 1_200_000,
  GS: 400_000,
  JNJ: 600_000,
  UNH: 500_000,
  XOM: 900_000,
  CVX: 700_000,
  TSLA: 4_100_000,
  V: 650_000,
};

const MOCK_QUOTE = {
  symbol: "AAPL",
  optionType: "call",
  strike: 195,
  expirySecs: 30 * 86400,
  spotPrice: PRICES.AAPL,
  impliedVol: 0.28,
  price: 4.23,
  greeks: { delta: 0.42, gamma: 0.03, theta: -0.08, vega: 0.12, rho: 0.05 },
  computedAt: FIXED_NOW,
};

test.use({ viewport: { width: 1600, height: 900 } });

function seedMarket(app: AppPage) {
  app.gateway.sendMarketUpdateWithOpen(SESSION_OPEN, PRICES, VOLUMES);
}

function seedOrders(app: AppPage) {
  app.gateway.injectOrder({
    asset: "AAPL",
    side: "BUY",
    quantity: 2500,
    strategy: "TWAP",
    limitPrice: 192.34,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "NVDA",
    side: "BUY",
    quantity: 150,
    strategy: "LIMIT",
    limitPrice: 885.0,
    status: "filled",
  });
  app.gateway.injectOrder({
    asset: "MSFT",
    side: "SELL",
    quantity: 800,
    strategy: "VWAP",
    limitPrice: 418.67,
    status: "filled",
  });
  app.gateway.injectOrder({
    asset: "TSLA",
    side: "BUY",
    quantity: 1000,
    strategy: "POV",
    limitPrice: 178.45,
    status: "expired",
  });
  app.gateway.injectOrder({
    asset: "JPM",
    side: "SELL",
    quantity: 3000,
    strategy: "LIMIT",
    limitPrice: 205.0,
    status: "rejected",
  });
  app.gateway.injectOrder({
    asset: "AMZN",
    side: "BUY",
    quantity: 1800,
    strategy: "TWAP",
    limitPrice: 228.45,
    status: "filled",
  });
}

function seedOrdersHealthy(app: AppPage) {
  app.gateway.injectOrder({
    asset: "AAPL",
    side: "BUY",
    quantity: 2500,
    strategy: "TWAP",
    limitPrice: 192.34,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "NVDA",
    side: "BUY",
    quantity: 150,
    strategy: "LIMIT",
    limitPrice: 885.0,
    status: "filled",
  });
  app.gateway.injectOrder({
    asset: "MSFT",
    side: "SELL",
    quantity: 800,
    strategy: "VWAP",
    limitPrice: 418.67,
    status: "filled",
  });
  app.gateway.injectOrder({
    asset: "AMZN",
    side: "BUY",
    quantity: 1800,
    strategy: "TWAP",
    limitPrice: 228.45,
    status: "filled",
  });
}

async function dismissAllToasts(page: import("@playwright/test").Page) {
  const dismiss = page.getByTestId("alert-toast-dismiss");
  for (let i = 0; i < 10; i++) {
    if (!(await dismiss.isVisible().catch(() => false))) return;
    await dismiss.click({ timeout: 1_000 }).catch(() => {});
    await page.waitForTimeout(150);
  }
}

test("screenshot: trading dashboard", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(600);

  seedOrdersHealthy(app);

  app.gateway.sendNewsUpdate({
    id: "n1",
    symbol: "NVDA",
    headline: "NVIDIA reports record datacenter revenue, up 154% YoY",
    source: "Reuters",
    url: "https://example.com",
    publishedAt: FIXED_NOW - 120_000,
    sentiment: "positive",
    sentimentScore: 0.91,
    relatedSymbols: ["NVDA", "AMD"],
  });
  app.gateway.sendNewsUpdate({
    id: "n2",
    symbol: "AAPL",
    headline: "Apple Vision Pro sales exceed analyst expectations in Q1",
    source: "Bloomberg",
    url: "https://example.com",
    publishedAt: FIXED_NOW - 300_000,
    sentiment: "positive",
    sentimentScore: 0.74,
    relatedSymbols: ["AAPL"],
  });

  await page.waitForTimeout(500);
  await dismissAllToasts(page);
  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "01-trading-dashboard.png"),
  });
});

test("screenshot: order ticket pre-filled", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(600);

  const ticket = await app.getOrderTicket();
  await page.waitForTimeout(400);

  await ticket.container.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "02-order-ticket.png"),
  });
});

test("screenshot: order blotter with lifecycle", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(600);

  seedOrders(app);
  await page.waitForTimeout(500);

  const panel = await app.panelByTitle(/Orders.*active/i);
  await panel.waitFor({ state: "visible" });
  await page.waitForTimeout(400);

  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "03-order-blotter.png"),
  });
});

test("screenshot: algo trading workspace", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsAlgoTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(600);

  app.gateway.injectOrder({
    asset: "AAPL",
    side: "BUY",
    quantity: 5000,
    strategy: "TWAP",
    limitPrice: 192.34,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "NVDA",
    side: "BUY",
    quantity: 2000,
    strategy: "VWAP",
    limitPrice: 889.12,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "MSFT",
    side: "SELL",
    quantity: 3000,
    strategy: "POV",
    limitPrice: 418.67,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "TSLA",
    side: "BUY",
    quantity: 1500,
    strategy: "ICEBERG",
    limitPrice: 178.45,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "JPM",
    side: "BUY",
    quantity: 2500,
    strategy: "ARRIVAL_PRICE",
    limitPrice: 201.23,
    status: "filled",
  });
  await page.waitForTimeout(400);

  app.gateway.sendRecommendationUpdate({
    symbol: "NVDA",
    action: "BUY",
    confidence: 0.91,
    reason: "AI sector breakout, datacenter revenue up 154% YoY, volume surge above 20-day average",
    targetPrice: 920.0,
    generatedAt: FIXED_NOW,
  });
  app.gateway.sendRecommendationUpdate({
    symbol: "AAPL",
    action: "BUY",
    confidence: 0.78,
    reason: "Strong momentum signal with bullish RSI divergence, Vision Pro catalyst",
    targetPrice: 198.0,
    generatedAt: FIXED_NOW,
  });
  app.gateway.sendRecommendationUpdate({
    symbol: "MSFT",
    action: "HOLD",
    confidence: 0.65,
    reason: "Approaching resistance at 425, wait for earnings confirmation",
    targetPrice: 425.0,
    generatedAt: FIXED_NOW,
  });
  app.gateway.sendRecommendationUpdate({
    symbol: "TSLA",
    action: "SELL",
    confidence: 0.72,
    reason: "Delivery miss, downside risk to 160 if support at 175 breaks",
    targetPrice: 160.0,
    generatedAt: FIXED_NOW,
  });
  await page.waitForTimeout(400);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "04-algo-workspace.png"),
  });
});

test("screenshot: fixed income workspace", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsFiTrader(MARKET_ASSETS, "ws-fi-analysis");
  await app.waitForOverlayGone();
  await page.waitForTimeout(300);

  await page.route("/api/gateway/analytics/bond-price", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_BOND_PRICE_RESPONSE),
    })
  );
  await page.route("/api/gateway/analytics/spread-analysis", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_SPREAD_ANALYSIS_RESPONSE),
    })
  );
  await page.route("/api/gateway/analytics/duration-ladder", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_DURATION_LADDER_RESPONSE),
    })
  );
  await page.route("/api/gateway/analytics/vol-surface/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_VOL_SURFACE_RESPONSE),
    })
  );

  const spreadPanel = await app.panelByTitle(/Spread Analysis/i);
  await spreadPanel.getByRole("button", { name: /Compute Spreads/i }).click();
  await spreadPanel.getByText("G-Spread").first().waitFor({ timeout: 5_000 });
  const rateOptions = page.getByTestId("rate-option-panel");
  await rateOptions.getByTestId("rate-option-price-btn").click();
  await rateOptions.getByTestId("rate-option-result").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05-fixed-income.png"),
  });

  await page.setViewportSize({ width: 1000, height: 1300 });
  await page
    .locator(".flexlayout__tabset_tabbar_outer", { hasText: "Rate Options (Black-76)" })
    .getByTitle("Maximise panel group")
    .click();
  await rateOptions.getByTestId("rate-option-mode-strategy").click();
  await rateOptions.getByTestId("rate-strategy-price-btn").click();
  await rateOptions.getByTestId("rate-strategy-result").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await rateOptions.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05b-rate-option-strategies.png"),
  });

  await page.route("/api/gateway/analytics/rate-option-strategy", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_RATE_OPTION_SMILE_STRATEGY_RESPONSE),
    })
  );
  await rateOptions.getByTestId("rs-smile-toggle").check();
  await rateOptions.getByTestId("strategy-select").selectOption("risk-reversal");
  await rateOptions.getByTestId("rate-strategy-price-btn").click();
  await rateOptions.getByTestId("smile-chart").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await rateOptions.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05c-rate-option-smile.png"),
  });

  await page.route("/api/gateway/analytics/rate-option", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_RATE_OPTION_NORMAL_RESPONSE),
    })
  );
  await rateOptions.getByTestId("rate-option-mode-single").click();
  await rateOptions.getByTestId("ro-voltype-normal").click();
  await rateOptions.getByTestId("rate-option-price-btn").click();
  await rateOptions.getByTestId("rate-option-equiv-vol").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await rateOptions.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05d-rate-option-normal-vol.png"),
  });
});

test("screenshot: rates book", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsFiTrader(MARKET_ASSETS, "ws-fi-analysis");
  await app.waitForOverlayGone();
  await page.setViewportSize({ width: 1000, height: 1300 });
  // Rates Book is the last tab of the Rate Options tabset, behind its overflow menu.
  const tabbar = page.locator(".flexlayout__tabset_tabbar_outer", { hasText: "Rate Options" });
  await tabbar.getByTitle("Maximise panel group").click();
  await tabbar.locator(".flexlayout__tab_button_overflow").click();
  await page
    .locator(".flexlayout__popup_menu_item", { hasText: "Rates Book (swaps & options)" })
    .click();
  const panel = page.getByTestId("rates-book-panel");
  await panel.getByTestId("rates-hedge").check();
  await panel.getByTestId("rates-preview-btn").click();
  await panel.getByTestId("rates-quote").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05e-rates-book-ticket.png"),
  });

  await panel.getByTestId("rates-view-blotter").click();
  await panel.getByTestId("rates-blotter").waitFor({ timeout: 5_000 });
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05f-rates-book-blotter.png"),
  });

  await panel.getByTestId("rates-view-positions").click();
  await panel.getByTestId("rates-positions").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05g-rates-book-positions.png"),
  });

  await panel.getByTestId("rates-view-post-trade").click();
  await panel.getByTestId("rates-pt-RTTPD120001").click();
  await panel.getByTestId("rates-confirmation-text").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05o-rates-book-post-trade.png"),
  });

  await panel.getByTestId("rates-view-ticket").click();
  await panel.getByTestId("rates-exercise-bermudan-annual").click();
  await panel.getByTestId("rates-expiry").fill("2");
  await panel.getByTestId("rates-tenor").fill("8");
  await panel.getByTestId("rates-preview-btn").click();
  await panel.getByText("10nc2 payer Bermudan").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05p-rates-book-bermudan.png"),
  });
});

test("screenshot: rates RFQ", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsFiTrader(MARKET_ASSETS, "ws-fi-trading");
  await app.waitForOverlayGone();
  await page.setViewportSize({ width: 1000, height: 1300 });
  // Rates RFQ is the last tab of the order blotter tabset, behind its overflow menu.
  const tabbar = page.locator(".flexlayout__tabset_tabbar_outer", { hasText: "Orders (active" });
  await tabbar.getByTitle("Maximise panel group").click();
  await tabbar.locator(".flexlayout__tab_button_overflow").click();
  await page.locator(".flexlayout__popup_menu_item", { hasText: "Rates RFQ" }).click();
  const panel = page.getByTestId("rates-rfq-panel");
  await panel.getByTestId("rfq-dealer-HPS").click();
  await panel.getByTestId("rfq-dealer-FNW").click();
  await panel.getByTestId("rfq-hedge").check();
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05h-rates-rfq-request.png"),
  });

  await panel.getByTestId("rfq-send-btn").click();
  await panel.getByTestId("rfq-detail").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05i-rates-rfq-quotes.png"),
  });

  await panel.getByTestId("rfq-view-desk").click();
  await panel.getByTestId("rfq-desk").waitFor({ timeout: 5_000 });
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05j-rates-rfq-desk.png"),
  });
});

/** Opens Desk Chat, the last tab of the FI Trading order tabset, behind its overflow menu. */
async function openDeskChat(page: Page) {
  const tabbar = page.locator(".flexlayout__tabset_tabbar_outer", { hasText: "Orders (active" });
  await tabbar.getByTitle("Maximise panel group").click();
  await tabbar.locator(".flexlayout__tab_button_overflow").click();
  await page.locator(".flexlayout__popup_menu_item", { hasText: "Desk Chat" }).click();
  return page.getByTestId("desk-chat-panel");
}

test("screenshot: desk chat", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsFiTrader(MARKET_ASSETS, "ws-fi-trading");
  await app.waitForOverlayGone();
  await page.setViewportSize({ width: 1000, height: 1100 });
  const panel = await openDeskChat(page);
  await panel.getByTestId("chat-axe").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05k-desk-chat.png"),
  });

  await panel.getByTestId("chat-axe-toggle").click();
  await panel.getByTestId("chat-axe-size").fill("250m");
  await panel.getByTestId("chat-axe-level").fill("41bp vol");
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05l-desk-chat-axe.png"),
  });

  await panel.getByTestId("chat-view-new").click();
  await panel.getByTestId("chat-person-client-7").check();
  await panel.getByTestId("chat-person-sales-2").check();
  await panel.getByTestId("chat-title").fill("Harbourline · rates hedging");
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05m-desk-chat-new.png"),
  });
});

test("screenshot: desk chat compliance", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsAdmin();
  await app.waitForOverlayGone();
  await page.setViewportSize({ width: 1000, height: 1100 });
  // Admin workspaces do not carry Desk Chat; add it from the picker and maximise it.
  await page.getByTestId("component-picker").locator("button").first().click();
  await page.getByTestId("add-panel-desk-chat").click();
  const panel = page.getByTestId("desk-chat-panel");
  await panel.waitFor({ timeout: 5_000 });
  await page
    .locator(".flexlayout__tabset_tabbar_outer", { hasText: "Desk Chat" })
    .getByTitle("Maximise panel group")
    .click();
  await panel.getByTestId("chat-view-compliance").click();
  await panel.getByTestId("chat-verify").click();
  await panel.getByTestId("chat-verify-result").waitFor({ timeout: 5_000 });
  await page.waitForTimeout(300);
  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "05n-desk-chat-compliance.png"),
  });
});

test("screenshot: option pricing (Black-Scholes)", async ({ page }) => {
  const app = new AppPage(page);
  await app.goto({ assets: MARKET_ASSETS, url: "/?ws=ws-options" });
  await app.waitForDashboard();
  app.gateway.sendAuthIdentity({
    user: DERIVATIVES_TRADER,
    limits: DERIVATIVES_TRADER_LIMITS,
  });
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(400);

  await page.route("/api/gateway/analytics/quote", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_QUOTE),
    })
  );
  await page.waitForTimeout(400);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "06-option-pricing.png"),
  });
});

test("screenshot: market heatmap", async ({ page }) => {
  const app = new AppPage(page);
  await app.goto({ user: DEFAULT_ADMIN, assets: MARKET_ASSETS, url: "/?ws=ws-market-feeds" });
  await app.waitForDashboard();
  app.gateway.sendAuthIdentity({ user: DEFAULT_ADMIN });
  await app.waitForOverlayGone();

  app.gateway.sendMarketUpdateWithOpen(SESSION_OPEN, PRICES, VOLUMES);
  await page.waitForTimeout(1000);

  const panel = await app.panelByTitle(/Market Heatmap/i);
  await panel.waitFor({ state: "visible" });
  await page.waitForTimeout(400);

  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "07-market-heatmap.png"),
  });
});

test("screenshot: kill switch dialog", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(400);

  seedOrders(app);
  await page.waitForTimeout(200);

  await page.getByRole("button", { name: /Kill Switch/i }).click();
  await page.waitForSelector('[data-testid="kill-switch-dialog"]', {
    timeout: 5_000,
  });
  await page.waitForTimeout(200);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "08-kill-switch.png"),
  });
});

test("screenshot: mission control workspace", async ({ page }) => {
  const app = new AppPage(page);
  await app.goto({ user: DEFAULT_ADMIN, assets: MARKET_ASSETS, url: "/?ws=ws-system-status" });
  await app.waitForDashboard();
  app.gateway.sendAuthIdentity({ user: DEFAULT_ADMIN });
  await app.waitForOverlayGone();

  app.gateway.sendMarketUpdateWithOpen(SESSION_OPEN, PRICES, VOLUMES);
  await page.waitForTimeout(600);

  app.gateway.sendNewsUpdate({
    id: "mc1",
    symbol: "NVDA",
    headline: "NVIDIA H200 shipments exceed forecasts, AI infrastructure demand accelerating",
    source: "Reuters",
    url: "https://example.com",
    publishedAt: FIXED_NOW - 180_000,
    sentiment: "positive",
    sentimentScore: 0.88,
    relatedSymbols: ["NVDA", "AMD"],
  });
  app.gateway.sendNewsUpdate({
    id: "mc2",
    symbol: "JPM",
    headline: "Fed signals cautious stance on rate cuts amid sticky inflation data",
    source: "Bloomberg",
    url: "https://example.com",
    publishedAt: FIXED_NOW - 420_000,
    sentiment: "neutral",
    sentimentScore: 0.1,
    relatedSymbols: ["JPM", "BAC", "GS"],
  });
  app.gateway.sendNewsUpdate({
    id: "mc3",
    symbol: "TSLA",
    headline: "Tesla deliveries miss estimates for Q1, production ramp slower than expected",
    source: "CNBC",
    url: "https://example.com",
    publishedAt: FIXED_NOW - 600_000,
    sentiment: "negative",
    sentimentScore: -0.72,
    relatedSymbols: ["TSLA"],
  });
  await page.waitForTimeout(500);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "10-mission-control.png"),
  });
});

test("screenshot: session replay panel", async ({ page }) => {
  const mockSessions = {
    sessions: [
      {
        id: "sess-2026040501",
        userId: "trader-1",
        userName: "Alice Chen",
        userRole: "trader",
        startedAt: new Date(FIXED_NOW - 7200_000).toISOString(),
        endedAt: new Date(FIXED_NOW - 5400_000).toISOString(),
        durationMs: 1800_000,
        metadata: { userAgent: "Mozilla/5.0", viewport: { w: 1920, h: 1080 } },
      },
      {
        id: "sess-2026040502",
        userId: "algo-1",
        userName: "Bob Martinez",
        userRole: "trader",
        startedAt: new Date(FIXED_NOW - 5400_000).toISOString(),
        endedAt: new Date(FIXED_NOW - 3600_000).toISOString(),
        durationMs: 1800_000,
        metadata: { userAgent: "Mozilla/5.0", viewport: { w: 2560, h: 1440 } },
      },
      {
        id: "sess-2026040503",
        userId: "fi-1",
        userName: "Carol Davis",
        userRole: "trader",
        startedAt: new Date(FIXED_NOW - 3600_000).toISOString(),
        endedAt: new Date(FIXED_NOW - 2400_000).toISOString(),
        durationMs: 1200_000,
        metadata: { userAgent: "Mozilla/5.0", viewport: { w: 1920, h: 1080 } },
      },
      {
        id: "sess-2026040504",
        userId: "admin-1",
        userName: "Sarah Kim",
        userRole: "admin",
        startedAt: new Date(FIXED_NOW - 2400_000).toISOString(),
        endedAt: new Date(FIXED_NOW - 900_000).toISOString(),
        durationMs: 1500_000,
        metadata: { userAgent: "Mozilla/5.0", viewport: { w: 1920, h: 1080 } },
      },
      {
        id: "sess-2026040505",
        userId: "trader-2",
        userName: "David Park",
        userRole: "trader",
        startedAt: new Date(FIXED_NOW - 600_000).toISOString(),
        endedAt: null,
        durationMs: null,
        metadata: { userAgent: "Mozilla/5.0", viewport: { w: 1920, h: 1080 } },
      },
    ],
    total: 5,
  };

  const app = new AppPage(page);
  app.gateway = await GatewayMock.attach(page, { user: DEFAULT_ADMIN });

  await page.unroute("/api/replay/sessions");
  await page.route("/api/replay/sessions**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(mockSessions),
    })
  );

  await page.unroute("/api/replay/config");
  await page.route("/api/replay/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        recordingEnabled: true,
        updatedBy: "admin-1",
        updatedAt: new Date().toISOString(),
      }),
    })
  );

  await page.route("/api/user-service/users", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    })
  );
  await page.route("/api/journal/journal**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ entries: [] }),
    })
  );

  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("dashboard-layout") || key.startsWith("veta-layout")) {
        localStorage.removeItem(key);
      }
    }
  });
  await page.goto("/?ws=ws-administration");
  await app.waitForDashboard();
  app.gateway.sendAuthIdentity({ user: DEFAULT_ADMIN });
  await app.waitForOverlayGone();
  await page.waitForTimeout(500);

  const replayTab = page.locator(".flexlayout__tab_button", { hasText: /Session Replay/i }).first();
  await replayTab.click();
  await page.waitForTimeout(800);

  await page.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "11-session-replay.png"),
  });
});

test("screenshot: order blotter with formatting", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(600);

  seedOrders(app);
  app.gateway.injectOrder({
    asset: "META",
    side: "BUY",
    quantity: 500,
    strategy: "LIMIT",
    limitPrice: 518.9,
    status: "filled",
  });
  app.gateway.injectOrder({
    asset: "GS",
    side: "SELL",
    quantity: 200,
    strategy: "TWAP",
    limitPrice: 458.7,
    status: "executing",
  });
  app.gateway.injectOrder({
    asset: "BAC",
    side: "BUY",
    quantity: 5000,
    strategy: "VWAP",
    limitPrice: 39.45,
    status: "filled",
  });
  await page.waitForTimeout(500);

  const panel = await app.panelByTitle(/Orders.*active/i);
  await panel.waitFor({ state: "visible" });
  await page.waitForTimeout(400);

  await panel.getByRole("button", { name: /Format/i }).click();
  await page.waitForTimeout(400);

  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "09-column-formatting.png"),
  });
});

test("screenshot: symbol search with results", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(400);

  const searchInput = page.getByTestId("symbol-search-input");
  if (await searchInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await searchInput.fill("AAPL");
    await page.waitForTimeout(300);
    await page.screenshot({
      animations: "disabled",
      caret: "hide",
      path: path.join(OUT_DIR, "ug-symbol-search.png"),
    });
    await searchInput.fill("");
  } else {
    await page.screenshot({
      animations: "disabled",
      caret: "hide",
      path: path.join(OUT_DIR, "ug-symbol-search.png"),
    });
  }
});

test("screenshot: trade paste preview", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(400);

  const searchInput = page.getByTestId("symbol-search-input");
  if (await searchInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await searchInput.fill("BUY 5000 AAPL US Equity @ 192.34 TWAP");
    await page.waitForTimeout(300);
    await page.screenshot({
      animations: "disabled",
      caret: "hide",
      path: path.join(OUT_DIR, "ug-trade-paste.png"),
    });
    await searchInput.fill("");
  } else {
    await page.screenshot({
      animations: "disabled",
      caret: "hide",
      path: path.join(OUT_DIR, "ug-trade-paste.png"),
    });
  }
});

test("screenshot: blotter multi-select", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsTrader(MARKET_ASSETS);
  await app.waitForOverlayGone();
  seedMarket(app);
  await app.waitForLivePrices().catch(() => {});
  await page.waitForTimeout(400);

  seedOrders(app);
  await page.waitForTimeout(400);

  const selectAll = page.getByTestId("select-all-checkbox");
  if (await selectAll.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await selectAll.click();
    await page.waitForTimeout(200);
  }

  const panel = await app.panelByTitle(/Orders.*active/i);
  await panel.waitFor({ state: "visible" });
  await page.waitForTimeout(300);

  await panel.screenshot({
    animations: "disabled",
    caret: "hide",
    path: path.join(OUT_DIR, "ug-blotter-multiselect.png"),
  });
});
