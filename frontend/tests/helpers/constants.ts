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
  volType: "lognormal",
  vegaUnit: "vol-point",
  strikeVol: 0.2,
  greeks: { delta: 3097, gamma: 16, vega: 6392, theta: -175, dv01: 3073 },
  computedAt: mockNow(),
};

export const MOCK_RATE_OPTION_STRATEGY_RESPONSE = {
  family: "swaption",
  strategy: "straddle",
  label: "Straddle",
  forward: 0.04403,
  notional: 10000000,
  legs: [
    {
      kind: "up",
      instrument: "swaption",
      side: "payer",
      strike: 0.04,
      quantity: 1,
      vol: 0.2,
      premium: 247.21,
      price: 247214,
      pv: 247214,
      greeks: {
        delta: 3097,
        gamma: 16,
        vega: 6392,
        theta: -175,
        dv01: 3073,
      },
    },
    {
      kind: "down",
      instrument: "swaption",
      side: "receiver",
      strike: 0.04,
      quantity: 1,
      vol: 0.2,
      premium: 73.53,
      price: 73529,
      pv: 73529,
      greeks: {
        delta: -1209,
        gamma: 16,
        vega: 6392,
        theta: -175,
        dv01: -1250,
      },
    },
  ],
  price: 320743,
  premium: 320.74,
  premiumUnit: "bp",
  volType: "lognormal",
  vegaUnit: "vol-point",
  greeks: {
    delta: 1887,
    gamma: 33,
    vega: 12785,
    theta: -350,
    dv01: 1822,
  },
  breakevens: [0.03255, 0.04745],
  maxProfit: null,
  maxLoss: 320743,
  payoff: [
    [0.02403, 366842],
    [0.02453, 345310],
    [0.02503, 323778],
    [0.02553, 302246],
    [0.02603, 280715],
    [0.02653, 259183],
    [0.02703, 237651],
    [0.02753, 216119],
    [0.02803, 194588],
    [0.02853, 173056],
    [0.02903, 151524],
    [0.02953, 129992],
    [0.03003, 108461],
    [0.03053, 86929],
    [0.03103, 65397],
    [0.03153, 43865],
    [0.03203, 22334],
    [0.03253, 802],
    [0.03303, -20730],
    [0.03353, -42262],
    [0.03403, -63793],
    [0.03453, -85325],
    [0.03503, -106857],
    [0.03553, -128389],
    [0.03603, -149920],
    [0.03653, -171452],
    [0.03703, -192984],
    [0.03753, -214516],
    [0.03803, -236047],
    [0.03853, -257579],
    [0.03903, -279111],
    [0.03953, -300643],
    [0.04, -320743],
    [0.04003, -319312],
    [0.04053, -297780],
    [0.04103, -276248],
    [0.04153, -254716],
    [0.04203, -233185],
    [0.04253, -211653],
    [0.04303, -190121],
    [0.04353, -168590],
    [0.04403, -147058],
    [0.04453, -125526],
    [0.04503, -103994],
    [0.04553, -82463],
    [0.04603, -60931],
    [0.04653, -39399],
    [0.04703, -17867],
    [0.04753, 3664],
    [0.04803, 25196],
    [0.04853, 46728],
    [0.04903, 68260],
    [0.04953, 89791],
    [0.05003, 111323],
    [0.05053, 132855],
    [0.05103, 154387],
    [0.05153, 175918],
    [0.05203, 197450],
    [0.05253, 218982],
    [0.05303, 240514],
    [0.05353, 262045],
    [0.05403, 283577],
    [0.05453, 305109],
    [0.05503, 326641],
    [0.05553, 348172],
    [0.05603, 369704],
    [0.05653, 391236],
    [0.05703, 412768],
    [0.05753, 434299],
    [0.05803, 455831],
    [0.05853, 477363],
    [0.05903, 498895],
    [0.05953, 520426],
    [0.06003, 541958],
    [0.06053, 563490],
    [0.06103, 585022],
    [0.06153, 606553],
    [0.06203, 628085],
    [0.06253, 649617],
    [0.06303, 671149],
    [0.06353, 692680],
    [0.06403, 714212],
  ].map(([forward, pnl]) => ({ forward, pnl })),
  computedAt: mockNow(),
};

export const MOCK_RATE_OPTION_SMILE_STRATEGY_RESPONSE = {
  family: "swaption",
  strategy: "risk-reversal",
  label: "Risk reversal (long payer)",
  forward: 0.04403,
  notional: 10000000,
  legs: [
    {
      kind: "down",
      instrument: "swaption",
      side: "receiver",
      strike: 0.035,
      quantity: -1,
      vol: 0.2311,
      premium: 32.84,
      price: 32837,
      pv: -32837,
      greeks: {
        delta: 576,
        gamma: -9,
        vega: -4226,
        theta: 130,
        dv01: 447,
      },
    },
    {
      kind: "up",
      instrument: "swaption",
      side: "payer",
      strike: 0.045,
      quantity: 1,
      vol: 0.1978,
      premium: 131.09,
      price: 131086,
      pv: 131086,
      greeks: {
        delta: 2134,
        gamma: 20,
        vega: 7521,
        theta: -205,
        dv01: 2312,
      },
    },
  ],
  price: 98249,
  premium: 98.25,
  premiumUnit: "bp",
  volType: "lognormal",
  vegaUnit: "vol-point",
  greeks: {
    delta: 2710,
    gamma: 11,
    vega: 3295,
    theta: -75,
    dv01: 2758,
  },
  breakevens: [0.04728],
  maxProfit: null,
  maxLoss: null,
  payoff: [
    [0.02403, -570516],
    [0.02453, -548985],
    [0.02503, -527453],
    [0.02553, -505921],
    [0.02603, -484389],
    [0.02653, -462858],
    [0.02703, -441326],
    [0.02753, -419794],
    [0.02803, -398262],
    [0.02853, -376731],
    [0.02903, -355199],
    [0.02953, -333667],
    [0.03003, -312136],
    [0.03053, -290604],
    [0.03103, -269072],
    [0.03153, -247540],
    [0.03203, -226009],
    [0.03253, -204477],
    [0.03303, -182945],
    [0.03353, -161413],
    [0.03403, -139882],
    [0.03453, -118350],
    [0.035, -98249],
    [0.03503, -98249],
    [0.03553, -98249],
    [0.03603, -98249],
    [0.03653, -98249],
    [0.03703, -98249],
    [0.03753, -98249],
    [0.03803, -98249],
    [0.03853, -98249],
    [0.03903, -98249],
    [0.03953, -98249],
    [0.04003, -98249],
    [0.04053, -98249],
    [0.04103, -98249],
    [0.04153, -98249],
    [0.04203, -98249],
    [0.04253, -98249],
    [0.04303, -98249],
    [0.04353, -98249],
    [0.04403, -98249],
    [0.04453, -98249],
    [0.045, -98249],
    [0.04503, -96818],
    [0.04553, -75286],
    [0.04603, -53755],
    [0.04653, -32223],
    [0.04703, -10691],
    [0.04753, 10841],
    [0.04803, 32372],
    [0.04853, 53904],
    [0.04903, 75436],
    [0.04953, 96968],
    [0.05003, 118499],
    [0.05053, 140031],
    [0.05103, 161563],
    [0.05153, 183095],
    [0.05203, 204626],
    [0.05253, 226158],
    [0.05303, 247690],
    [0.05353, 269222],
    [0.05403, 290753],
    [0.05453, 312285],
    [0.05503, 333817],
    [0.05553, 355349],
    [0.05603, 376880],
    [0.05653, 398412],
    [0.05703, 419944],
    [0.05753, 441476],
    [0.05803, 463007],
    [0.05853, 484539],
    [0.05903, 506071],
    [0.05953, 527603],
    [0.06003, 549134],
    [0.06053, 570666],
    [0.06103, 592198],
    [0.06153, 613730],
    [0.06203, 635261],
    [0.06253, 656793],
    [0.06303, 678325],
    [0.06353, 699857],
    [0.06403, 721388],
  ].map(([forward, pnl]) => ({ forward, pnl })),
  smileCurve: [
    [0.02202, 0.3113],
    [0.02422, 0.2942],
    [0.02642, 0.2787],
    [0.02862, 0.2647],
    [0.03082, 0.2519],
    [0.03302, 0.2405],
    [0.03523, 0.2301],
    [0.03743, 0.2209],
    [0.03963, 0.2129],
    [0.04183, 0.2059],
    [0.04403, 0.2],
    [0.04623, 0.1952],
    [0.04844, 0.1914],
    [0.05064, 0.1886],
    [0.05284, 0.1866],
    [0.05504, 0.1854],
    [0.05724, 0.1848],
    [0.05944, 0.1848],
    [0.06165, 0.1852],
    [0.06385, 0.186],
    [0.06605, 0.1871],
  ].map(([strike, vol]) => ({ strike, vol })),
  computedAt: mockNow(),
};

export const MOCK_RATE_OPTION_NORMAL_RESPONSE = {
  instrument: "swaption",
  side: "payer",
  expiryYears: 1,
  tenorYears: 5,
  strike: 0.04,
  vol: 0.0085,
  notional: 10000000,
  forward: 0.04403,
  annuity: 4.3063,
  price: 249009,
  premium: 249.01,
  premiumUnit: "bp",
  volType: "normal",
  vegaUnit: "bp",
  strikeVol: 0.0085,
  equivalentVol: 0.2028,
  greeks: {
    delta: 2939,
    gamma: 18,
    vega: 1535,
    theta: -179,
    dv01: 2912,
  },
  computedAt: mockNow(),
};

/** Rates book mocks, generated from the real pricers (backend rates-book.ts on the default curve). */
export const MOCK_RATES_CATALOGUE = {
  indices: [
    {
      index: "SOFR",
      currency: "USD",
      label: "SOFR",
      dayCount: "ACT/360",
      fixedFrequency: 1,
      spotLagDays: 2,
    },
    {
      index: "SONIA",
      currency: "GBP",
      label: "SONIA",
      dayCount: "ACT/365F",
      fixedFrequency: 1,
      spotLagDays: 0,
    },
    {
      index: "ESTR",
      currency: "EUR",
      label: "€STR",
      dayCount: "ACT/360",
      fixedFrequency: 1,
      spotLagDays: 2,
    },
  ],
  books: ["RATES-SWAPS", "RATES-VOL", "RATES-HEDGE"],
  productTypes: [
    {
      type: "irs",
      label: "Interest rate swap (OIS)",
    },
    {
      type: "option",
      label: "Swaption, cap, floor or bond option",
    },
    {
      type: "strategy",
      label: "Option strategy (straddle, collar, butterfly…)",
    },
  ],
};

export const MOCK_RATES_QUOTE = {
  description: "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
  side: "buy",
  mark: {
    pv: 2472141.6,
    premium: 247.21416,
    premiumUnit: "bp",
    delta: 30969.232,
    dv01: 30726.783,
    vega: 63924.799,
    theta: -1751.3643,
    matured: false,
  },
  hedge: {
    product: {
      type: "irs",
      index: "SOFR",
      swap: {
        startYears: 1,
        tenorYears: 5,
        fixedRate: 0.044527238,
        direction: "receive-fixed",
        notional: 69293000,
      },
    },
    description: "USD SOFR 1y×5y OIS, receive fixed 4.453%, 69.29m",
  },
};

/** /rates/price for a 10nc2 payer Bermudan, from the real tree pricer. */
export const MOCK_RATES_BERMUDAN_QUOTE = {
  description: "Buy USD SOFR 10nc2 payer Bermudan (annual) swaption, 4.00% strike, physical, 100m",
  side: "buy",
  mark: {
    pv: 6146914.67,
    premium: 614.69,
    premiumUnit: "bp",
    delta: 39401.02,
    dv01: 39401.02,
    vega: 198458.41,
    theta: -1290.93,
    matured: false,
  },
  hedge: {
    product: {
      type: "irs",
      index: "SOFR",
      swap: {
        startYears: 2,
        tenorYears: 8,
        fixedRate: 0.046174,
        direction: "receive-fixed",
        notional: 61845000,
      },
    },
    description: "USD SOFR 2y×8y OIS, receive fixed 4.617%, 61.84m",
  },
};

export const MOCK_RATES_TRADES = [
  {
    tradeId: "RTTPD120001",
    state: "LIVE",
    product: {
      type: "option",
      index: "SOFR",
      settlement: "physical",
      option: {
        instrument: "swaption",
        side: "payer",
        expiryYears: 1,
        tenorYears: 5,
        strike: 0.04,
        vol: 0.2,
        notional: 100000000,
      },
    },
    side: "buy",
    description: "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
    bookedPv: 2472141.6,
    premium: 247.21416,
    premiumUnit: "bp",
    counterparty: "Northwind Pension",
    book: "RATES-VOL",
    confirmation: { status: "issued", issuedAt: 1796117400000 },
    settlements: [
      {
        id: "RTTPD120001-PREM",
        kind: "premium",
        amount: -2472141.6,
        currency: "USD",
        payDate: "2026-12-03",
        status: "pending",
      },
    ],
    events: [
      { at: 1796117400000, type: "booked", detail: "trade booked" },
      {
        at: 1796117400000,
        type: "confirmation",
        detail: "confirmation issued, awaiting affirmation",
      },
    ],
    traderId: "fi-trader",
    bookedAt: 1796117400000,
    ts: 1796117400000,
  },
  {
    tradeId: "RTTPD120002",
    state: "LIVE",
    product: {
      type: "irs",
      index: "SOFR",
      swap: {
        startYears: 1,
        tenorYears: 5,
        fixedRate: 0.044527238,
        direction: "receive-fixed",
        notional: 69293000,
      },
    },
    side: "buy",
    description: "USD SOFR 1y×5y OIS, receive fixed 4.453%, 69.29m",
    bookedPv: 0,
    premium: 0.044527238,
    premiumUnit: "rate",
    counterparty: "Street",
    book: "RATES-HEDGE",
    confirmation: {
      status: "affirmed",
      issuedAt: 1796117400000,
      affirmedAt: 1796117400000,
      affirmedBy: "electronic",
    },
    clearing: {
      status: "cleared",
      ccp: "VETA-CCP",
      submittedAt: 1796117400000,
      ccpTradeId: "CCP-S00000001",
      initialMargin: 1586100,
      clearedAt: 1796117401000,
    },
    settlements: [],
    events: [
      { at: 1796117400000, type: "booked", detail: "trade booked" },
      {
        at: 1796117401000,
        type: "clearing",
        detail: "cleared at VETA-CCP as CCP-S00000001, initial margin 1586100",
      },
    ],
    traderId: "fi-trader",
    bookedAt: 1796117400000,
    ts: 1796117400000,
    hedgeFor: "RTTPD120001",
  },
  {
    tradeId: "RTTPD120003",
    state: "LIVE",
    product: {
      type: "irs",
      index: "SONIA",
      swap: {
        startYears: 0,
        tenorYears: 10,
        fixedRate: 0.0425,
        direction: "receive-fixed",
        notional: 50000000,
      },
    },
    side: "buy",
    description: "GBP SONIA 10y OIS, receive fixed 4.250%, 50m",
    bookedPv: -667113.21,
    premium: 0.044167912,
    premiumUnit: "rate",
    counterparty: "Harbour Life",
    book: "RATES-SWAPS",
    confirmation: {
      status: "affirmed",
      issuedAt: 1796290200000,
      affirmedAt: 1796291100000,
      affirmedBy: "fi-trader",
    },
    clearing: { status: "pending", ccp: "VETA-CCP", submittedAt: 1796290200000 },
    settlements: [],
    events: [{ at: 1796290200000, type: "booked", detail: "trade booked" }],
    traderId: "fi-trader",
    bookedAt: 1796290200000,
    ts: 1796290200000,
  },
  {
    tradeId: "RTTPD120004",
    state: "LIVE",
    product: {
      type: "strategy",
      index: "ESTR",
      strategy: {
        family: "capfloor",
        strategy: "collar",
        tenorYears: 5,
        strike: 0.03,
        vol: 0.25,
        notional: 25000000,
      },
    },
    side: "sell",
    description: "Sell EUR €STR 5y cap/floor collar, 3.00%, 25m",
    bookedPv: 1010427.6,
    premium: -404.17105,
    premiumUnit: "bp",
    counterparty: "Alpine Corp",
    book: "RATES-VOL",
    confirmation: {
      status: "affirmed",
      issuedAt: 1796549400000,
      affirmedAt: 1796549400000,
      affirmedBy: "electronic",
    },
    settlements: [
      {
        id: "RTTPD120004-PREM",
        kind: "premium",
        amount: 1010427.6,
        currency: "EUR",
        payDate: "2026-12-08",
        status: "settled",
        settledAt: 1796688000000,
      },
    ],
    events: [{ at: 1796549400000, type: "booked", detail: "trade booked" }],
    traderId: "fi-trader",
    bookedAt: 1796549400000,
    ts: 1796549400000,
  },
];

export const MOCK_RATES_CONFIRMATION = {
  tradeId: "RTTPD120001",
  confirmation: { status: "issued", issuedAt: 1796117400000 },
  text: "CONFIRMATION RTTPD120001\n\nTrade reference  RTTPD120001\nTrade date       2026-12-01\nParties          VETA Rates Desk (book RATES-VOL) and Northwind Pension\nTransaction      Buy USD SOFR 1y\u00d75y payer swaption, 4.00% strike, physical, 100m\nBuyer            VETA Rates Desk\nSeller           Northwind Pension\nOption type      Payer swaption\nExercise         European, expiry 2027-12-01\nSettlement       Physical, into the underlying swap\nUnderlying swap  5y SOFR OIS from expiry, fixed 4.0000%\nNotional         USD 100,000,000.00\nPremium          USD 2,472,141.60 paid by VETA Rates Desk on 2026-12-03\nClearing         Uncleared, bilateral under ISDA Master Agreement and CSA\nDocumentation    ISDA 2021 Interest Rate Derivatives Definitions\nStatus           Issued, awaiting affirmation",
};

export const MOCK_RATES_POSITIONS = {
  rows: [
    {
      tradeId: "RTTPD120004",
      description: "Sell EUR €STR 5y cap/floor collar, 3.00%, 25m",
      book: "RATES-VOL",
      counterparty: "Alpine Corp",
      side: "sell",
      bookedAt: 1796549400000,
      bookedPv: 1010427.6,
      pv: 1010427.6,
      pnl: 0,
      delta: 8266.7964,
      dv01: 8036.6876,
      vega: 13091.135,
      theta: -280.81454,
      matured: false,
    },
    {
      tradeId: "RTTPD120003",
      description: "GBP SONIA 10y OIS, receive fixed 4.250%, 50m",
      book: "RATES-SWAPS",
      counterparty: "Harbour Life",
      side: "buy",
      bookedAt: 1796290200000,
      bookedPv: -667113.21,
      pv: -656106.87,
      pnl: 11006.334,
      delta: -39819.03,
      dv01: -40854.318,
      vega: 0,
      theta: 517.93466,
      matured: false,
    },
    {
      tradeId: "RTTPD120001",
      description: "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
      book: "RATES-VOL",
      counterparty: "Northwind Pension",
      side: "buy",
      bookedAt: 1796117400000,
      bookedPv: 2472141.6,
      pv: 2404092.2,
      pnl: -68049.443,
      delta: 31053.486,
      dv01: 30849.859,
      vega: 61902.299,
      theta: -1810.0087,
      matured: false,
    },
    {
      tradeId: "RTTPD120002",
      description: "USD SOFR 1y×5y OIS, receive fixed 4.453%, 69.29m",
      book: "RATES-HEDGE",
      counterparty: "Street",
      side: "buy",
      bookedAt: 1796117400000,
      bookedPv: 0,
      pv: 33400.46,
      pnl: 33400.46,
      delta: -29592.898,
      dv01: -30818.741,
      vega: 0,
      theta: 1492.1507,
      matured: false,
      hedgeFor: "RTTPD120001",
    },
  ],
  totals: {
    pv: 2791813.4,
    pnl: -23642.649,
    delta: -30091.645,
    dv01: -32786.512,
    vega: 74993.433,
    theta: -80.73792,
  },
  byBook: [
    {
      book: "RATES-HEDGE",
      trades: 1,
      pv: 33400.46,
      pnl: 33400.46,
      delta: -29592.898,
      dv01: -30818.741,
      vega: 0,
      theta: 1492.1507,
    },
    {
      book: "RATES-SWAPS",
      trades: 1,
      pv: -656106.87,
      pnl: 11006.334,
      delta: -39819.03,
      dv01: -40854.318,
      vega: 0,
      theta: 517.93466,
    },
    {
      book: "RATES-VOL",
      trades: 2,
      pv: 3414519.8,
      pnl: -68049.443,
      delta: 39320.282,
      dv01: 38886.547,
      vega: 74993.433,
      theta: -2090.8233,
    },
  ],
  markedAt: 1798104600000,
};

/** Rates RFQ mocks, generated from the real engine (backend/src/rfq/rates-rfq.ts). Times are
 * relative to MOCK_RATES_RFQ_NOW; GatewayMock moves them to the test's clock. */
export const MOCK_RATES_RFQ_NOW = 1798122672000;

export const MOCK_RATES_DEALERS = [
  {
    id: "NBM",
    name: "Northbridge Markets",
    width: 0.8,
    responseRate: 0.97,
    latencyMs: [600, 2000],
    refreshMs: [2000, 4000],
    lastLookRate: 0.02,
  },
  {
    id: "CWY",
    name: "Calder & Wynn",
    width: 1,
    responseRate: 0.95,
    latencyMs: [800, 2500],
    refreshMs: [2500, 5000],
    lastLookRate: 0.03,
  },
  {
    id: "MRD",
    name: "Meridian Rates",
    width: 0.9,
    responseRate: 0.92,
    latencyMs: [1000, 3000],
    refreshMs: [2000, 4500],
    lastLookRate: 0.04,
  },
  {
    id: "HPS",
    name: "Harbour Point Securities",
    width: 1.2,
    responseRate: 0.9,
    latencyMs: [1500, 4000],
    refreshMs: [3000, 6000],
    lastLookRate: 0.05,
  },
  {
    id: "FNW",
    name: "Fenwick Capital",
    width: 1.4,
    responseRate: 0.85,
    latencyMs: [2000, 5000],
    refreshMs: [3000, 6000],
    lastLookRate: 0.08,
  },
  {
    id: "VETA",
    name: "VETA Rates Desk",
    width: 1,
    responseRate: 1,
    latencyMs: [0, 0],
    refreshMs: [0, 0],
    lastLookRate: 0,
    human: true,
  },
];

export const MOCK_RATES_RFQS = [
  {
    rfqId: "RRMJK4R7",
    product: {
      type: "option",
      index: "SOFR",
      settlement: "physical",
      option: {
        instrument: "swaption",
        side: "receiver",
        expiryYears: 1,
        tenorYears: 5,
        strike: 0.035,
        vol: 0.007855690644973795,
        notional: 50000000,
        volType: "normal",
      },
    },
    description: "USD SOFR 1y×5y receiver swaption, 3.50% strike, physical, 50m",
    basis: "normal-vol",
    unit: "bp vol",
    requesterId: "meridian-pension",
    requesterRole: "external-client",
    deltaHedge: false,
    mid: 77.85878431701543,
    width: 2,
    state: "QUOTING",
    createdAt: 1798122666000,
    expiresAt: 1798122726000,
    quotes: [
      {
        dealerId: "VETA",
        dealerName: "VETA Rates Desk",
        human: true,
        status: "PENDING",
        nextAt: 1798122666000,
        skew: -0.56,
      },
      {
        dealerId: "NBM",
        dealerName: "Northbridge Markets",
        human: false,
        status: "QUOTED",
        nextAt: 1798122672440.193,
        skew: -0.56,
        bid: 77.01,
        offer: 78.61,
        quotedAt: 1798122670000,
      },
      {
        dealerId: "CWY",
        dealerName: "Calder & Wynn",
        human: false,
        status: "QUOTED",
        nextAt: 1798122675050.2412,
        skew: -0.56,
        bid: 76.58,
        offer: 78.58,
        quotedAt: 1798122672000,
      },
    ],
    events: [
      {
        at: 1798122666000,
        kind: "SENT",
        detail: "RFQ sent to 3 dealer(s)",
      },
    ],
    ts: 1798122672000,
  },
  {
    rfqId: "RRMJK4S1",
    product: {
      type: "option",
      index: "SOFR",
      settlement: "physical",
      option: {
        instrument: "swaption",
        side: "payer",
        expiryYears: 1,
        tenorYears: 5,
        strike: 0.04,
        vol: 0.2,
        notional: 100000000,
      },
    },
    description: "USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
    basis: "premium",
    unit: "bp",
    requesterId: "trader-3",
    requesterRole: "trader",
    deltaHedge: true,
    mid: 244.62537930914382,
    width: 7.416424935168056,
    state: "QUOTING",
    createdAt: 1798122666000,
    expiresAt: 1798122726000,
    quotes: [
      {
        dealerId: "NBM",
        dealerName: "Northbridge Markets",
        human: false,
        status: "QUOTED",
        nextAt: 1798122672440.193,
        skew: -0.56,
        bid: 241.48,
        offer: 247.42,
        quotedAt: 1798122670000,
      },
      {
        dealerId: "CWY",
        dealerName: "Calder & Wynn",
        human: false,
        status: "QUOTED",
        nextAt: 1798122675050.2412,
        skew: -0.56,
        bid: 239.88,
        offer: 247.3,
        quotedAt: 1798122672000,
      },
      {
        dealerId: "MRD",
        dealerName: "Meridian Rates",
        human: false,
        status: "QUOTED",
        nextAt: 1798122673550.2412,
        skew: -0.56,
        bid: 240.68,
        offer: 247.36,
        quotedAt: 1798122671000,
      },
      {
        dealerId: "HPS",
        dealerName: "Harbour Point Securities",
        human: false,
        status: "QUOTED",
        nextAt: 1798122672660.2896,
        skew: -0.56,
        bid: 240.43,
        offer: 249.33,
        quotedAt: 1798122669000,
      },
      {
        dealerId: "FNW",
        dealerName: "Fenwick Capital",
        human: false,
        status: "QUOTED",
        nextAt: 1798122672660.2896,
        skew: -0.56,
        bid: 239.69,
        offer: 250.07,
        quotedAt: 1798122669000,
      },
    ],
    events: [
      {
        at: 1798122666000,
        kind: "SENT",
        detail: "RFQ sent to 5 dealer(s)",
      },
    ],
    ts: 1798122672000,
  },
  {
    rfqId: "RRMJK4Q2",
    product: {
      type: "irs",
      index: "SONIA",
      swap: {
        startYears: 0,
        tenorYears: 10,
        fixedRate: 0.04,
        direction: "pay-fixed",
        notional: 250000000,
      },
    },
    description: "GBP SONIA 10y OIS, 250m",
    side: "buy",
    basis: "rate",
    unit: "%",
    requesterId: "trader-3",
    requesterRole: "trader",
    deltaHedge: false,
    mid: 4.414871391580753,
    width: 0.0055,
    state: "EXECUTED",
    createdAt: 1798122600000,
    expiresAt: 1798122630000,
    quotes: [
      {
        dealerId: "NBM",
        dealerName: "Northbridge Markets",
        human: false,
        status: "DONE_AWAY",
        nextAt: 1798122606440.193,
        skew: -0.56,
        bid: 4.4131,
        offer: 4.4175,
        quotedAt: 1798122604000,
      },
      {
        dealerId: "CWY",
        dealerName: "Calder & Wynn",
        human: false,
        status: "DONE",
        nextAt: 1798122609050.2412,
        skew: -0.56,
        bid: 4.4119,
        offer: 4.4174,
        quotedAt: 1798122606000,
      },
      {
        dealerId: "HPS",
        dealerName: "Harbour Point Securities",
        human: false,
        status: "DONE_AWAY",
        nextAt: 1798122606660.2896,
        skew: -0.56,
        bid: 4.4123,
        offer: 4.4189,
        quotedAt: 1798122603000,
      },
    ],
    events: [
      {
        at: 1798122600000,
        kind: "SENT",
        detail: "RFQ sent to 3 dealer(s)",
      },
      {
        at: 1798122606000,
        kind: "DONE",
        detail: "Lifted Calder & Wynn at 4.4174",
        dealerId: "CWY",
      },
    ],
    ts: 1798122606000,
    fill: {
      dealerId: "CWY",
      dealerName: "Calder & Wynn",
      side: "buy",
      level: 4.4174,
      at: 1798122606000,
      tradeIds: ["RT001"],
    },
    cover: 4.4175,
  },
];

// ── Desk chat (fictional people and firms) ──

const CHAT_T0 = MOCK_RATES_RFQ_NOW - 40 * 60_000;
const CHAT_CAROL = { id: "trader-3", name: "Carol Davis", role: "trader" };
const CHAT_TOM = { id: "sales-2", name: "Tom Reyes", role: "sales" };
const CHAT_NADIA = {
  id: "client-7",
  name: "Nadia Osei",
  role: "external-client",
  firm: "Harbourline Pensions",
};
const CHAT_SWAPTION = {
  type: "option",
  index: "SOFR",
  option: {
    instrument: "swaption",
    side: "payer",
    expiryYears: 1,
    tenorYears: 5,
    strike: 0.04,
    vol: 0.2,
    notional: 100_000_000,
  },
};

export const MOCK_CHAT_DIRECTORY = [
  { ...CHAT_TOM, firm: null },
  { id: "desk-head-1", name: "Priya Anand", role: "desk-head", firm: null },
  CHAT_NADIA,
  { id: "client-9", name: "Marco Bellini", role: "external-client", firm: "Lindqvist Asset Mgmt" },
];

const chatMessage = (
  conversationId: string,
  seq: number,
  from: { id: string; name: string; role: string },
  minutes: number,
  body: string,
  extra: Record<string, unknown> = {}
) => ({
  messageId: `${conversationId}-${seq}`,
  conversationId,
  seq,
  senderId: from.id,
  senderName: from.name,
  senderRole: from.role,
  kind: "text",
  body,
  sentAt: CHAT_T0 + minutes * 60_000,
  prevHash: String(seq - 1).padStart(64, "0"),
  hash: String(seq).padStart(64, "0"),
  ...extra,
});

const GROUP = "GRP-harbourline";
export const MOCK_CHAT_GROUP_MESSAGES = [
  chatMessage(GROUP, 1, CHAT_NADIA, 0, "Morning both. Looking to hedge the 2032 liability bucket."),
  chatMessage(GROUP, 2, CHAT_TOM, 2, "Morning Nadia, Carol's on rates options today."),
  chatMessage(GROUP, 3, CHAT_NADIA, 5, "1y5y payer 100m vs 4.00?", {
    kind: "quote",
    quote: {
      product: CHAT_SWAPTION,
      description: "USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
    },
  }),
  chatMessage(
    GROUP,
    4,
    CHAT_CAROL,
    6,
    "Carol Davis sent RFQ RR8 for USD SOFR 1y×5y payer swaption to VETA Rates Desk, Northbridge Markets, Calder & Wynn",
    {
      kind: "system",
      rfqId: "RR8",
    }
  ),
  chatMessage(
    GROUP,
    5,
    CHAT_CAROL,
    9,
    "Axe: we sell USD SOFR 2y×10y receiver swaption, 3.50% strike",
    {
      kind: "axe",
      axe: {
        product: {
          ...CHAT_SWAPTION,
          option: {
            ...CHAT_SWAPTION.option,
            side: "receiver",
            expiryYears: 2,
            tenorYears: 10,
            strike: 0.035,
          },
        },
        side: "sell",
        description: "USD SOFR 2y×10y receiver swaption, 3.50% strike, physical, 100m",
        size: "250m",
        level: "41bp vol",
        note: "Good till 4pm London",
      },
    }
  ),
];

const DM = "DM-sales-2--trader-3";
export const MOCK_CHAT_DM_MESSAGES = [
  chatMessage(DM, 1, CHAT_TOM, 12, "Harbourline might come back for the 2y10y, keep the axe live."),
  chatMessage(DM, 2, CHAT_TOM, 13, "Lindqvist asking for SONIA 5y swap levels after lunch."),
];

const conversation = (
  conversationId: string,
  kind: string,
  title: string,
  members: unknown[],
  last: unknown,
  unread: number
) => ({
  conversationId,
  kind,
  title,
  members,
  createdBy: "trader-3",
  createdAt: CHAT_T0,
  state: "OPEN",
  last,
  unread,
  online: { "trader-3": true, "sales-2": true, "client-7": kind !== "direct" },
});

export const MOCK_CHAT_CONVERSATIONS = [
  conversation(
    GROUP,
    "group",
    "Harbourline · rates hedging",
    [CHAT_CAROL, CHAT_TOM, CHAT_NADIA],
    MOCK_CHAT_GROUP_MESSAGES.at(-1),
    0
  ),
  conversation(
    DM,
    "direct",
    "Carol Davis, Tom Reyes",
    [CHAT_CAROL, CHAT_TOM],
    MOCK_CHAT_DM_MESSAGES.at(-1),
    2
  ),
];

export const MOCK_CHAT_THREADS: Record<string, unknown> = {
  [GROUP]: {
    conversation: MOCK_CHAT_CONVERSATIONS[0],
    messages: MOCK_CHAT_GROUP_MESSAGES,
    receipts: [
      { id: "sales-2", name: "Tom Reyes", seq: 5 },
      { id: "client-7", name: "Nadia Osei", seq: 5 },
    ],
    online: MOCK_CHAT_CONVERSATIONS[0].online,
  },
  [DM]: {
    conversation: MOCK_CHAT_CONVERSATIONS[1],
    messages: MOCK_CHAT_DM_MESSAGES,
    receipts: [],
    online: MOCK_CHAT_CONVERSATIONS[1].online,
  },
};

export const MOCK_CHAT_VERIFY = {
  conversations: 2,
  messages: 7,
  breaks: [],
  verifiedAt: MOCK_RATES_RFQ_NOW,
};
