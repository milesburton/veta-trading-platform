import { mockNow } from "./mockClock.ts";
/**
 * Shared test constants for the Playwright test suite.
 *
 * Centralises values that are duplicated across GatewayMock, authFixtures,
 * fixtures, and individual spec files so that a single source of truth
 * exists for every mock response and default value.
 */

// ── Auth / User constants ────────────────────────────────────────────────────

export type { AssetDef, AuthUser, TradingLimits } from "./authFixtures.ts";
export {
  ALGO_TRADER,
  ALGO_TRADER_LIMITS,
  ANALYST_LIMITS,
  DEFAULT_ADMIN,
  DEFAULT_ASSETS,
  DEFAULT_LIMITS,
  DEFAULT_TRADER,
  DERIVATIVES_TRADER,
  DERIVATIVES_TRADER_LIMITS,
  EXTERNAL_CLIENT_LIMITS,
  EXTERNAL_CLIENT_USER,
  FI_TRADER,
  FI_TRADER_LIMITS,
  RESEARCH_ANALYST,
  SALES_LIMITS,
  SALES_USER,
} from "./authFixtures.ts";

// ── Health / Ready helpers ───────────────────────────────────────────────────

/**
 * Standardised gateway-ready response body used by GatewayMock and
 * individual spec files that mock the /api/gateway/ready endpoint.
 */
function buildReadyBody(extraServices?: Record<string, boolean>): Record<string, unknown> {
  return {
    ready: true,
    startedAt: mockNow() - 300_000,
    upgradeInProgress: false,
    upgradeMessage: null,
    dataDepth: { totalSymbols: 5, avgDays: 3.2, minDays: 1.5, queriedAt: mockNow() },
    services: {
      bus: true,
      marketSim: true,
      userService: true,
      journal: true,
      ems: true,
      oms: true,
      analytics: true,
      marketData: true,
      featureEngine: true,
      signalEngine: true,
      recommendationEngine: true,
      scenarioEngine: true,
      llmAdvisory: true,
      ...extraServices,
    },
  };
}

/**
 * Default ready body (no extra services).
 */
export const DEFAULT_READY_BODY = buildReadyBody();

const MOCK_STATUS_SERVICES: readonly [string, string, string, string, number][] = [
  ["gateway", "Gateway", "gateway", "core", 0],
  ["marketSim", "Market Sim", "market-sim", "core", 0],
  ["userService", "User Service", "user-service", "core", 0],
  ["journal", "Journal", "journal", "core", 0],
  ["ems", "EMS", "ems", "core", 0],
  ["oms", "OMS", "oms", "core", 0],
  ["analytics", "Analytics", "analytics", "data", 1],
  ["marketData", "Market Data", "market-data-service", "data", 0],
];

export function buildServicesStatusBody(): Record<string, unknown> {
  const checkedAt = mockNow();
  const services = MOCK_STATUS_SERVICES.map(([id, name, composeName, category, tier]) => ({
    id,
    name,
    composeName,
    category,
    tier,
    optional: false,
    status: "ok",
    version: "test",
    meta: {},
    checkedAt,
  }));
  return { commit: "test", checkedAt, counts: { ok: services.length }, services };
}

// ── Market data ──────────────────────────────────────────────────────────────

/**
 * Default live prices that mirror the DEFAULT_ASSETS symbols.
 */
export const PRICES: Record<string, number> = {
  AAPL: 185.5,
  MSFT: 390.0,
  GOOGL: 176.5,
  NVDA: 889.0,
  AMZN: 228.0,
};

/**
 * Default volumes used alongside PRICES in market-update mocks.
 */
const VOLUMES: Record<string, number> = Object.fromEntries(
  Object.keys(PRICES).map((s) => [s, 1_000])
);

// ── Archetype / Role constants ───────────────────────────────────────────────

/**
 * Sample archetype identifiers used in registration and auth-flow tests.
 */
const SAMPLE_ARCHETYPE_IDS = {
  trader: "archetype-trader-001",
  analyst: "archetype-analyst-001",
  admin: "archetype-admin-001",
} as const;

/**
 * Sample archetype IDs as an array for iteration in registration tests.
 */
export const SAMPLE_ARCHETYPE_IDS_LIST = [
  "equity-high-touch",
  "fi-voice",
  "derivatives-high-touch",
] as const;

// ── Mock analytics responses ─────────────────────────────────────────────────

export const MOCK_BOND_PRICE_RESPONSE = {
  price: 987.43,
  yieldAnnual: 0.0488,
  modifiedDuration: 8.72,
  convexity: 92.4,
  dv01: 0.8618,
  cashFlows: [],
  computedAt: mockNow(),
};

export const MOCK_SPREAD_ANALYSIS_RESPONSE = {
  bondYield: 0.0488,
  tenorYears: 10,
  govSpotRate: 0.0445,
  gSpread: 43.0,
  zSpread: 44.2,
  oas: 44.2,
  computedAt: mockNow(),
};

export const MOCK_DURATION_LADDER_RESPONSE = {
  positions: [
    {
      bondIndex: 0,
      totalDv01: 0.8618,
      modifiedDuration: 8.72,
      contributions: [
        { bondIndex: 0, tenorLabel: "2y", dv01Contribution: 0.12 },
        { bondIndex: 0, tenorLabel: "5y", dv01Contribution: 0.31 },
        { bondIndex: 0, tenorLabel: "10y", dv01Contribution: 0.43 },
      ],
    },
  ],
  buckets: [
    { tenorLabel: "3m", tenorYears: 0.25, netDv01: 0 },
    { tenorLabel: "1y", tenorYears: 1, netDv01: 0 },
    { tenorLabel: "2y", tenorYears: 2, netDv01: 0.12 },
    { tenorLabel: "5y", tenorYears: 5, netDv01: 0.31 },
    { tenorLabel: "10y", tenorYears: 10, netDv01: 0.43 },
    { tenorLabel: "30y", tenorYears: 30, netDv01: 0 },
  ],
  totalPortfolioDv01: 0.8618,
  computedAt: mockNow(),
};

export const MOCK_VOL_SURFACE_RESPONSE = {
  symbol: "AAPL",
  spotPrice: 189.3,
  atTheMoneyVol: 0.25,
  expiries: [7 * 86400, 14 * 86400, 30 * 86400, 60 * 86400, 90 * 86400],
  moneynesses: [0.7, 0.8, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2, 1.3],
  surface: (() => {
    const expiries = [
      { secs: 7 * 86400, label: "7d" },
      { secs: 14 * 86400, label: "14d" },
      { secs: 30 * 86400, label: "30d" },
      { secs: 60 * 86400, label: "60d" },
      { secs: 90 * 86400, label: "90d" },
    ];
    const moneynesses = [0.7, 0.8, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2, 1.3];
    const spot = 189.3;
    const atm = 0.25;
    const skew = -0.1;
    const curvature = 0.05;
    return expiries.flatMap(({ secs, label }) =>
      moneynesses.map((m) => {
        const lnM = Math.log(m);
        const iv = Math.max(0.01, atm * (1 + skew * lnM + curvature * lnM * lnM));
        return {
          expirySecs: secs,
          expiryLabel: label,
          moneyness: m,
          strike: Math.round(spot * m * 100) / 100,
          impliedVol: iv,
        };
      })
    );
  })(),
  computedAt: mockNow(),
};

export const MARKET_HOURS_BODY = {
  assetClasses: {
    equity: {
      calendarLabel: "XNAS",
      isOpen: false,
      phase: "After Hours",
      phaseCode: "AFTER_HOURS",
      allowOutOfHoursOverride: true,
    },
    fx: {
      calendarLabel: "FX",
      isOpen: true,
      phase: "Continuous Trading",
      phaseCode: "CONTINUOUS",
      allowOutOfHoursOverride: true,
    },
    commodity: {
      calendarLabel: "XCME",
      isOpen: false,
      phase: "Market Closed",
      phaseCode: "CLOSED",
      allowOutOfHoursOverride: true,
    },
    bond: {
      calendarLabel: "SIFMA",
      isOpen: false,
      phase: "Market Closed",
      phaseCode: "CLOSED",
      allowOutOfHoursOverride: true,
    },
  },
};

export const MARKET_CALENDAR_BODY = {
  venues: [
    {
      id: "XNAS",
      label: "US equities (NYSE, Nasdaq)",
      timezone: "America/New_York",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-24",
          name: "Christmas Eve",
          closesAt: "13:00",
        },
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
        {
          date: "2027-01-18",
          name: "Martin Luther King Jr. Day",
        },
        {
          date: "2027-02-15",
          name: "Presidents Day",
        },
      ],
    },
    {
      id: "SIFMA",
      label: "US bonds (SIFMA)",
      timezone: "America/New_York",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-24",
          name: "Christmas Eve",
          closesAt: "14:00",
        },
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2026-12-31",
          name: "New Year's Eve",
          closesAt: "14:00",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
        {
          date: "2027-01-18",
          name: "Martin Luther King Jr. Day",
        },
      ],
    },
    {
      id: "XCME",
      label: "Commodities (CME, NYMEX)",
      timezone: "America/Chicago",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
        {
          date: "2027-01-18",
          name: "Martin Luther King Jr. Day",
          closesAt: "13:30",
        },
        {
          date: "2027-02-15",
          name: "Presidents Day",
          closesAt: "13:30",
        },
        {
          date: "2027-03-26",
          name: "Good Friday",
        },
      ],
    },
    {
      id: "XLON",
      label: "London",
      timezone: "Europe/London",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-24",
          name: "Christmas Eve",
          closesAt: "12:30",
        },
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2026-12-28",
          name: "Boxing Day (substitute)",
        },
        {
          date: "2026-12-31",
          name: "New Year's Eve",
          closesAt: "12:30",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
      ],
    },
    {
      id: "XPAR",
      label: "Paris, Amsterdam",
      timezone: "Europe/Paris",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-24",
          name: "Christmas Eve",
          closesAt: "14:00",
        },
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2026-12-31",
          name: "New Year's Eve",
          closesAt: "14:00",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
        {
          date: "2027-03-26",
          name: "Good Friday",
        },
      ],
    },
    {
      id: "XETR",
      label: "Frankfurt (Xetra)",
      timezone: "Europe/Berlin",
      today: "2026-12-07",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-24",
          name: "Christmas Eve",
        },
        {
          date: "2026-12-25",
          name: "Christmas Day",
        },
        {
          date: "2026-12-30",
          name: "Final session of the year",
          closesAt: "14:00",
        },
        {
          date: "2026-12-31",
          name: "New Year's Eve",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
      ],
    },
    {
      id: "XTKS",
      label: "Tokyo",
      timezone: "Asia/Tokyo",
      today: "2026-12-08",
      coveredThrough: "2027-12-31",
      closures: [
        {
          date: "2026-12-31",
          name: "Year-end closure",
        },
        {
          date: "2027-01-01",
          name: "New Year's Day",
        },
        {
          date: "2027-01-11",
          name: "Coming of Age Day",
        },
        {
          date: "2027-02-11",
          name: "National Foundation Day",
        },
        {
          date: "2027-02-23",
          name: "Emperor's Birthday",
        },
      ],
    },
  ],
};

export const MOCK_RATE_OPTION_RESPONSE = {
  instrument: "swaption",
  side: "payer",
  expiryYears: 1,
  tenorYears: 5,
  strike: 0.04,
  vol: 0.2,
  notional: 10_000_000,
  forward: 0.04403,
  annuity: 4.5123,
  price: 247_214,
  premium: 247.21,
  premiumUnit: "bp",
  greeks: { delta: 3097, gamma: 16, vega: 6392, theta: -175, dv01: 3073 },
  computedAt: mockNow(),
};
