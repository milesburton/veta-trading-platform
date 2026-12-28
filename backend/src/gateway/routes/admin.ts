import { CORS_HEADERS } from "#veta/http";
import { broadcastAll } from "../connections.ts";
import { type AuthResult, type GatewayContext, isResponse } from "../context.ts";

type OrderSpec = {
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  limitPriceFactor: number;
  strategy: string;
  algoParams: Record<string, unknown>;
  expiresAt: number;
  delayMs: number;
};

function requireAdmin(auth: AuthResult): Response | null {
  if (auth.user.role !== "admin") {
    return new Response(JSON.stringify({ error: "Admin role required" }), {
      status: 403,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
  return null;
}

const LOADGEN_ACCOUNT_ID = "loadgen";

function requireLoadTestCaller(auth: AuthResult): Response | null {
  const isLoadgen = auth.user.id === LOADGEN_ACCOUNT_ID && auth.user.role === "oncall";
  return isLoadgen ? null : requireAdmin(auth);
}

function requireAdminOrOncall(auth: AuthResult): Response | null {
  if (auth.user.role !== "admin" && auth.user.role !== "oncall") {
    return new Response(JSON.stringify({ error: "Admin or oncall role required" }), {
      status: 403,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
  return null;
}

function busUnavailable(producerReady: boolean): Response | null {
  if (producerReady) return null;
  return new Response(JSON.stringify({ error: "Bus unavailable" }), {
    status: 503,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

// docs: /user-guide/admin-tools/
export function testTraderIds(): string[] {
  return (process.env.LOAD_TEST_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// docs: /user-guide/admin-tools/
// codeql[js/biased-cryptographic-random]: false positive, this is the
// standard unbiased 53-bit-to-double conversion, not a biased
// division/modulo, and the value is non-cryptographic simulation jitter.
function secureRandomFloat(): number {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const hi = buf[0] >>> 5;
  const lo = buf[1] >>> 6;
  return (hi * 2 ** 26 + lo) * 2 ** -53;
}

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  const limit = Math.floor(0x1_00_00_00_00 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % maxExclusive;
}

function makeWave(
  assets: string[],
  count: number,
  strategyMix: Array<{ strategy: string; algoParams: Record<string, unknown>; weight: number }>,
  sideRatio = 0.6,
  baseDelay = 0,
  spreadMs = 8_000
): OrderSpec[] {
  const totalWeight = strategyMix.reduce((s, m) => s + m.weight, 0);
  const orders: OrderSpec[] = [];
  for (let i = 0; i < count; i++) {
    const asset = assets[i % assets.length];
    const side: "BUY" | "SELL" = secureRandomFloat() < sideRatio ? "BUY" : "SELL";
    const tier = secureRandomFloat();
    const quantity =
      tier < 0.6
        ? Math.round(10 + secureRandomFloat() * 90)
        : tier < 0.9
          ? Math.round(100 + secureRandomFloat() * 400)
          : Math.round(500 + secureRandomFloat() * 1500);
    const spread = secureRandomFloat() * 0.03 * (side === "BUY" ? 1 : -1);
    const limitPriceFactor = 1 + spread;
    let r = secureRandomFloat() * totalWeight;
    let chosen = strategyMix[0];
    for (const m of strategyMix) {
      r -= m.weight;
      if (r <= 0) {
        chosen = m;
        break;
      }
    }
    orders.push({
      asset,
      side,
      quantity,
      limitPriceFactor,
      strategy: chosen.strategy,
      algoParams: chosen.algoParams,
      expiresAt: 300 + Math.round(secureRandomFloat() * 600),
      delayMs: baseDelay + Math.round(secureRandomFloat() * spreadMs),
    });
  }
  return orders;
}

async function handleLoadTest(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const adminRej = requireLoadTestCaller(auth);
  if (adminRej) return adminRej;
  const busRej = busUnavailable(ctx.producer.isReady());
  if (busRej) return busRej;

  let body: {
    symbols?: string[];
    orderCount?: number;
    strategy?: string;
    quantityRange?: [number, number];
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  // docs: /user-guide/admin-tools/
  const ALL_SYMBOLS = [
    "AAPL",
    "MSFT",
    "GOOGL",
    "AMZN",
    "TSLA",
    "NVDA",
    "META",
    "JPM",
    "GS",
    "V",
    "MA",
    "UNH",
    "HD",
    "BAC",
    "DIS",
    "NFLX",
    "ADBE",
    "CRM",
    "CSCO",
    "PEP",
    "INTC",
    "AMD",
  ];
  const symbols = body.symbols ?? ALL_SYMBOLS;
  const maxOrderCount = Math.max(1, Number(process.env.LOAD_TEST_MAX_ORDERS ?? "5000"));
  const orderCount = Math.min(body.orderCount ?? 100, maxOrderCount);
  const strategy = body.strategy ?? "LIMIT";
  const jobId = `load-${Date.now()}`;

  const [qtyMin, qtyMax] = body.quantityRange ?? [10, 99];
  const MAX_QUANTITY = 1_000_000;
  const quantityRangeValid =
    Number.isInteger(qtyMin) &&
    Number.isInteger(qtyMax) &&
    qtyMin >= 0 &&
    qtyMax > qtyMin &&
    qtyMax <= MAX_QUANTITY;
  if (!quantityRangeValid) {
    return new Response(
      JSON.stringify({
        error: `quantityRange must be integers with 0 <= min < max <= ${MAX_QUANTITY}`,
      }),
      { status: 400, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }

  const loadTestUserIds = process.env.LOAD_TEST_USER_IDS;
  if (!loadTestUserIds) {
    return new Response(
      JSON.stringify({
        error:
          "LOAD_TEST_USER_IDS env var must be set on the gateway " +
          "with a comma-separated list of existing trader user IDs.",
      }),
      { status: 500, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
  const LOAD_TEST_USERS = loadTestUserIds
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const ORDERS_PER_SECOND_PER_USER = Number(process.env.LOAD_TEST_ORDERS_PER_SEC_PER_USER ?? "5");

  let prices: Record<string, number> = {};
  try {
    const res = await fetch(`${ctx.urls.marketSim}/prices`, {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) prices = (await res.json()) as Record<string, number>;
  } catch {
    /* fall through to defaults */
  }

  const FALLBACK_REF: Record<string, number> = {
    AAPL: 180,
    MSFT: 420,
    GOOGL: 170,
    AMZN: 200,
    TSLA: 250,
  };
  const refPrice = (sym: string) => prices[sym] ?? FALLBACK_REF[sym] ?? 100;

  const stride = 1000 / (ORDERS_PER_SECOND_PER_USER * LOAD_TEST_USERS.length);
  // docs: /user-guide/admin-tools/
  const pickFrom = <T>(xs: readonly T[]): T => xs[secureRandomInt(xs.length)];
  (async () => {
    for (let i = 0; i < orderCount; i++) {
      const symbol = pickFrom(symbols);
      const side = secureRandomFloat() < 0.5 ? "BUY" : "SELL";
      const attributedTrader = pickFrom(LOAD_TEST_USERS);
      const mid = refPrice(symbol);
      const jitter = 1 + (secureRandomFloat() - 0.5) * 0.04;
      const limitPrice =
        side === "BUY"
          ? Number((mid * jitter * 1.02).toFixed(2))
          : Number((mid * jitter * 0.98).toFixed(2));

      const quantity = qtyMin + secureRandomInt(qtyMax - qtyMin + 1);

      ctx.producer
        .send("orders.new", {
          clientOrderId: `${jobId}-${i}-${crypto.randomUUID().slice(0, 8)}`,
          asset: symbol,
          side,
          quantity,
          limitPrice,
          expiresAt: 300,
          strategy,
          algoParams: { strategy },
          userId: attributedTrader,
          userRole: "trader",
          _loadTestJobId: jobId,
        })
        .catch(() => {});

      if (i + 1 < orderCount && stride > 0) {
        await new Promise((r) => setTimeout(r, stride));
      }
    }
  })();

  ctx.publishAccessEvent({
    action: "http_request",
    userId: auth.user.id,
    userRole: auth.user.role,
    path: "/load-test",
  });

  return new Response(
    JSON.stringify({ jobId, submitted: orderCount, symbols, strategy, paced: true }),
    { status: 202, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
  );
}

export async function handleDemoDay(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const adminRej = requireAdminOrOncall(auth);
  if (adminRej) return adminRej;
  const busRej = busUnavailable(ctx.producer.isReady());
  if (busRej) return busRej;

  // docs: /user-guide/admin-tools/
  const demoTraders = testTraderIds();
  if (demoTraders.length === 0) {
    return new Response(
      JSON.stringify({
        error:
          "LOAD_TEST_USER_IDS env var must be set on the gateway with a " +
          "comma-separated list of existing trader user IDs to attribute demo orders to.",
      }),
      { status: 500, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }

  let body: { scenario?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const scenario = body.scenario ?? "standard";

  const livePrices: Record<string, number> = {};
  try {
    const priceRes = await fetch(`${ctx.urls.marketSim}/assets`);
    if (priceRes.ok) {
      const assets = (await priceRes.json()) as { symbol: string; price: number }[];
      for (const a of assets) livePrices[a.symbol] = a.price;
    }
  } catch {
    /* fall back to defaults */
  }

  const defaultPrices: Record<string, number> = {
    AAPL: 189,
    MSFT: 421,
    GOOGL: 175,
    AMZN: 185,
    TSLA: 172,
    NVDA: 870,
    META: 510,
    JPM: 195,
    GS: 460,
    V: 275,
  };
  const priceFor = (symbol: string) => livePrices[symbol] ?? defaultPrices[symbol] ?? 100;

  const ALL_ASSETS = ["AAPL", "MSFT", "GOOGL", "AMZN", "TSLA", "NVDA", "META", "JPM", "GS", "V"];
  const LARGE_CAP = ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META"];
  const FIN_ASSETS = ["JPM", "GS", "V"];

  const limitMix = [
    { strategy: "LIMIT", algoParams: { strategy: "LIMIT" }, weight: 4 },
    {
      strategy: "TWAP",
      algoParams: { strategy: "TWAP", slices: 4, intervalSeconds: 15 },
      weight: 2,
    },
    { strategy: "POV", algoParams: { strategy: "POV", povRate: 0.08 }, weight: 1 },
    { strategy: "VWAP", algoParams: { strategy: "VWAP", intervalSeconds: 20 }, weight: 1 },
  ];
  const algoHeavyMix = [
    { strategy: "LIMIT", algoParams: { strategy: "LIMIT" }, weight: 1 },
    {
      strategy: "TWAP",
      algoParams: { strategy: "TWAP", slices: 5, intervalSeconds: 10 },
      weight: 3,
    },
    { strategy: "POV", algoParams: { strategy: "POV", povRate: 0.1 }, weight: 2 },
    { strategy: "VWAP", algoParams: { strategy: "VWAP", intervalSeconds: 15 }, weight: 2 },
    { strategy: "ICEBERG", algoParams: { strategy: "ICEBERG", visibleQty: 100 }, weight: 1 },
    { strategy: "SNIPER", algoParams: { strategy: "SNIPER" }, weight: 1 },
    { strategy: "IS", algoParams: { strategy: "IS", urgency: 0.6 }, weight: 1 },
    { strategy: "MOMENTUM", algoParams: { strategy: "MOMENTUM", entryThresholdBps: 8 }, weight: 1 },
  ];
  const volatilityMix = [
    { strategy: "SNIPER", algoParams: { strategy: "SNIPER" }, weight: 3 },
    { strategy: "ICEBERG", algoParams: { strategy: "ICEBERG", visibleQty: 50 }, weight: 2 },
    { strategy: "ARRIVAL_PRICE", algoParams: { strategy: "ARRIVAL_PRICE" }, weight: 2 },
    {
      strategy: "MOMENTUM",
      algoParams: { strategy: "MOMENTUM", entryThresholdBps: 5, urgency: 0.8 },
      weight: 1,
    },
    { strategy: "LIMIT", algoParams: { strategy: "LIMIT" }, weight: 1 },
  ];

  let waves: OrderSpec[];
  let scenarioLabel: string;

  switch (scenario) {
    case "market-open": {
      scenarioLabel = "Market Open";
      waves = [
        ...makeWave(
          ALL_ASSETS,
          60,
          [
            { strategy: "LIMIT", algoParams: { strategy: "LIMIT" }, weight: 5 },
            { strategy: "SNIPER", algoParams: { strategy: "SNIPER" }, weight: 3 },
          ],
          0.65,
          0,
          3_000
        ),
        ...makeWave(ALL_ASSETS, 40, limitMix, 0.55, 4000, 10_000),
        ...makeWave(LARGE_CAP, 20, algoHeavyMix, 0.5, 15_000, 8000),
      ];
      break;
    }
    case "volatile": {
      scenarioLabel = "Volatile Session";
      waves = [
        ...makeWave(ALL_ASSETS, 40, volatilityMix, 0.7, 0, 5000),
        ...makeWave(ALL_ASSETS, 40, volatilityMix, 0.65, 6000, 5000),
        ...makeWave(ALL_ASSETS, 20, limitMix, 0.5, 12_000, 5000),
      ];
      break;
    }
    case "institutional": {
      scenarioLabel = "Institutional Flow";
      waves = [
        ...makeWave(
          LARGE_CAP,
          30,
          [
            {
              strategy: "TWAP",
              algoParams: { strategy: "TWAP", slices: 8, intervalSeconds: 20 },
              weight: 3,
            },
            { strategy: "VWAP", algoParams: { strategy: "VWAP", intervalSeconds: 25 }, weight: 3 },
            {
              strategy: "ICEBERG",
              algoParams: { strategy: "ICEBERG", visibleQty: 200 },
              weight: 2,
            },
          ],
          0.5,
          0,
          12_000
        ),
        ...makeWave(
          FIN_ASSETS,
          20,
          [
            { strategy: "ARRIVAL_PRICE", algoParams: { strategy: "ARRIVAL_PRICE" }, weight: 2 },
            {
              strategy: "TWAP",
              algoParams: { strategy: "TWAP", slices: 6, intervalSeconds: 15 },
              weight: 2,
            },
            {
              strategy: "ICEBERG",
              algoParams: { strategy: "ICEBERG", visibleQty: 150 },
              weight: 1,
            },
          ],
          0.45,
          5_000,
          10_000
        ),
      ];
      break;
    }
    default: {
      scenarioLabel = "Standard Trading Day";
      waves = [
        ...makeWave(ALL_ASSETS, 30, limitMix, 0.55, 0, 6000),
        ...makeWave(ALL_ASSETS, 25, algoHeavyMix, 0.5, 7000, 8000),
        ...makeWave(LARGE_CAP, 20, limitMix, 0.6, 16_000, 6000),
        ...makeWave(ALL_ASSETS, 15, volatilityMix, 0.45, 23_000, 5000),
        ...makeWave(FIN_ASSETS, 10, algoHeavyMix, 0.5, 29_000, 4000),
      ];
      break;
    }
  }

  const jobId = `demo-${Date.now()}`;
  const total = waves.length;

  for (const [i, spec] of waves.entries()) {
    const price = priceFor(spec.asset) * spec.limitPriceFactor;
    const order = {
      clientOrderId: `${jobId}-${i}`,
      asset: spec.asset,
      side: spec.side,
      quantity: spec.quantity,
      limitPrice: Math.round(price * 100) / 100,
      expiresAt: spec.expiresAt,
      strategy: spec.strategy,
      algoParams: spec.algoParams,
      userId: demoTraders[secureRandomInt(demoTraders.length)],
      userRole: "trader",
      _demoDayJobId: jobId,
    };
    if (spec.delayMs === 0) {
      await ctx.producer.send("orders.new", order);
    } else {
      setTimeout(() => {
        ctx.producer.send("orders.new", order).catch(() => {});
      }, spec.delayMs);
    }
  }

  ctx.publishAccessEvent({
    action: "http_request",
    userId: auth.user.id,
    userRole: auth.user.role,
    path: "/demo-day",
  });

  return new Response(JSON.stringify({ jobId, submitted: total, scenario: scenarioLabel }), {
    status: 202,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

async function handleLoadGenStart(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const rej = requireAdminOrOncall(auth);
  if (rej) return rej;
  const busRej = busUnavailable(ctx.producer.isReady());
  if (busRej) return busRej;

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  try {
    const status = ctx.loadAgent.start(body, { userId: auth.user.id, role: auth.user.role });
    return new Response(JSON.stringify(status), {
      status: 200,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 409,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
}

async function handleLoadGenStop(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const rej = requireAdminOrOncall(auth);
  if (rej) return rej;

  const status = ctx.loadAgent.stop({ userId: auth.user.id, role: auth.user.role });
  return new Response(JSON.stringify(status), {
    status: 200,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

async function handleLoadGenStatus(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const rej = requireAdminOrOncall(auth);
  if (rej) return rej;

  return new Response(JSON.stringify(ctx.loadAgent.status()), {
    status: 200,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

async function handleMarketHours(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const rej = requireAdmin(auth);
  if (rej) return rej;
  return proxyMarketHours(req, ctx, auth.user.id);
}

async function handleMarketHoursRead(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  return proxyMarketHours(req, ctx, auth.user.id);
}

async function handleMarketCalendar(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const headers = { "Content-Type": "application/json", ...CORS_HEADERS };
  try {
    const upstream = await fetch(`${ctx.urls.marketSim}/market-calendar`, {
      signal: AbortSignal.timeout(5_000),
    });
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response(JSON.stringify({ error: "Market simulator unavailable" }), {
      status: 502,
      headers,
    });
  }
}

async function proxyMarketHours(
  req: Request,
  ctx: GatewayContext,
  userId: string
): Promise<Response> {
  try {
    const init: RequestInit = { method: req.method, signal: AbortSignal.timeout(5_000) };
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null);
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
          status: 400,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify({ ...body, updatedBy: userId });
    }
    const upstream = await fetch(`${ctx.urls.marketSim}/admin/market-hours`, init);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  } catch {
    return new Response(JSON.stringify({ error: "Market simulator unavailable" }), {
      status: 502,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
}

async function handleSyntheticInstruments(req: Request, ctx: GatewayContext): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const rej = requireAdmin(auth);
  if (rej) return rej;
  return proxySyntheticInstruments(req, ctx, auth.user.id);
}

/** Read-only for any signed-in user: the header badge shows every role the instrument universe. */
async function handleSyntheticInstrumentsRead(
  req: Request,
  ctx: GatewayContext
): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  return proxySyntheticInstruments(req, ctx, auth.user.id);
}

const JSON_HEADERS = { "Content-Type": "application/json", ...CORS_HEADERS };

function isJsonObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** The upstream request for a read or a change; a Response when a PUT body is not a JSON object. */
async function syntheticInstrumentsInit(
  req: Request,
  userId: string
): Promise<RequestInit | Response> {
  const init: RequestInit = { method: req.method, signal: AbortSignal.timeout(5_000) };
  if (req.method !== "PUT") return init;
  const body: unknown = await req.json().catch(() => null);
  if (!isJsonObject(body)) {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }
  init.headers = { "Content-Type": "application/json" };
  init.body = JSON.stringify({ ...body, updatedBy: userId });
  return init;
}

/** Tells every connected client after a successful change. */
async function broadcastSyntheticInstruments(req: Request, upstream: Response): Promise<void> {
  if (req.method !== "PUT" || !upstream.ok) return;
  const data = (await upstream
    .clone()
    .json()
    .catch(() => null)) as { enabled: boolean } | null;
  if (data) broadcastAll({ event: "syntheticInstrumentsUpdate", data });
}

async function proxySyntheticInstruments(
  req: Request,
  ctx: GatewayContext,
  userId: string
): Promise<Response> {
  try {
    const init = await syntheticInstrumentsInit(req, userId);
    if (isResponse(init)) return init;
    const upstream = await fetch(`${ctx.urls.marketSim}/admin/synthetic-instruments`, init);
    await broadcastSyntheticInstruments(req, upstream);
    return new Response(upstream.body, { status: upstream.status, headers: JSON_HEADERS });
  } catch {
    return new Response(JSON.stringify({ error: "Market simulator unavailable" }), {
      status: 502,
      headers: JSON_HEADERS,
    });
  }
}

type AdminHandler = (req: Request, ctx: GatewayContext) => Promise<Response>;

/** Keyed by path, then method. */
const ADMIN_ROUTES: Readonly<Record<string, Readonly<Record<string, AdminHandler>>>> = {
  "/admin/synthetic-instruments": {
    GET: handleSyntheticInstruments,
    PUT: handleSyntheticInstruments,
  },
  "/synthetic-instruments": { GET: handleSyntheticInstrumentsRead },
  "/admin/market-hours": { GET: handleMarketHours, PUT: handleMarketHours },
  "/market-hours": { GET: handleMarketHoursRead },
  "/market-calendar": { GET: handleMarketCalendar },
  "/load-test": { POST: handleLoadTest },
  "/demo-day": { POST: handleDemoDay },
  "/load-gen/start": { POST: handleLoadGenStart },
  "/load-gen/stop": { POST: handleLoadGenStop },
  "/load-gen/status": { GET: handleLoadGenStatus },
};

export function handleAdminRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> | null {
  const methods = Object.hasOwn(ADMIN_ROUTES, path) ? ADMIN_ROUTES[path] : undefined;
  const handler = methods && Object.hasOwn(methods, req.method) ? methods[req.method] : undefined;
  return handler ? handler(req, ctx) : null;
}
