import { CORS_HEADERS } from "#veta/http";
import { type AuthResult, type GatewayContext, isResponse, type ServiceUrls } from "../context.ts";
import { proxyGet, proxyPost, proxyPut } from "../proxy.ts";

type Method = "GET" | "POST" | "PUT";
type Upstream = (match: RegExpMatchArray, search: string) => string;

interface Route {
  method: Method;
  path: string | RegExp;
  service: keyof ServiceUrls;
  upstream: Upstream;
  admin?: boolean;
  stamp?: "requestedBy" | "updatedBy";
}

const PROXY: Record<Method, (url: string, req: Request) => Promise<Response>> = {
  GET: proxyGet,
  POST: proxyPost,
  PUT: proxyPut,
};

const fixed =
  (upstreamPath: string): Upstream =>
  () =>
    upstreamPath;
const symbolWithSearch =
  (prefix: string): Upstream =>
  (m, search) =>
    `${prefix}/${encodeURIComponent(m[1])}${search}`;
const withTail =
  (prefix: string): Upstream =>
  (m) =>
    `${prefix}${m[1] ?? ""}`;

const ROUTES: Route[] = [
  // Analytics
  { method: "POST", path: "/analytics/quote", service: "analytics", upstream: fixed("/quote") },
  {
    method: "POST",
    path: "/analytics/scenario",
    service: "analytics",
    upstream: fixed("/scenario"),
  },
  {
    method: "POST",
    path: "/analytics/recommend",
    service: "analytics",
    upstream: fixed("/recommend"),
  },
  {
    method: "GET",
    path: /^\/analytics\/vol-profile\/(.+)$/,
    service: "analytics",
    upstream: symbolWithSearch("/vol-profile"),
  },
  {
    method: "GET",
    path: /^\/analytics\/greeks-surface\/(.+)$/,
    service: "analytics",
    upstream: symbolWithSearch("/greeks-surface"),
  },
  {
    method: "POST",
    path: "/analytics/bond-price",
    service: "analytics",
    upstream: fixed("/bond-price"),
  },
  {
    method: "POST",
    path: "/analytics/yield-curve",
    service: "analytics",
    upstream: fixed("/yield-curve"),
  },
  {
    method: "GET",
    path: /^\/analytics\/price-fan\/(.+)$/,
    service: "analytics",
    upstream: symbolWithSearch("/price-fan"),
  },
  {
    method: "POST",
    path: "/analytics/spread-analysis",
    service: "analytics",
    upstream: fixed("/spread-analysis"),
  },
  {
    method: "POST",
    path: "/analytics/duration-ladder",
    service: "analytics",
    upstream: fixed("/duration-ladder"),
  },
  {
    method: "POST",
    path: "/analytics/rate-option",
    service: "analytics",
    upstream: fixed("/rate-option"),
  },
  {
    method: "POST",
    path: "/analytics/rate-option-strategy",
    service: "analytics",
    upstream: fixed("/rate-option-strategy"),
  },
  { method: "POST", path: "/analytics/swap", service: "analytics", upstream: fixed("/swap") },
  {
    method: "GET",
    path: /^\/analytics\/vol-surface\/(.+)$/,
    service: "analytics",
    upstream: symbolWithSearch("/vol-surface"),
  },

  // Intelligence
  {
    method: "GET",
    path: /^\/intelligence\/features(\/.*)?$/,
    service: "featureEngine",
    upstream: withTail("/features"),
  },
  {
    method: "GET",
    path: /^\/intelligence\/signals(\/.*)?$/,
    service: "signalEngine",
    upstream: withTail("/signals"),
  },
  {
    method: "GET",
    path: "/intelligence/weights",
    service: "signalEngine",
    upstream: fixed("/weights"),
  },
  {
    method: "PUT",
    path: "/intelligence/weights",
    service: "signalEngine",
    upstream: fixed("/weights"),
    admin: true,
  },
  {
    method: "GET",
    path: "/intelligence/recommendations",
    service: "recommendationEngine",
    upstream: fixed("/recommendations"),
  },
  {
    method: "POST",
    path: "/intelligence/scenario",
    service: "scenarioEngine",
    upstream: fixed("/scenario"),
  },
  {
    method: "POST",
    path: "/intelligence/replay",
    service: "signalEngine",
    upstream: fixed("/replay"),
  },

  // Advisory: /advisory/jobs must precede the /advisory/:id pattern.
  { method: "GET", path: "/advisory/jobs", service: "llmAdvisory", upstream: fixed("/jobs") },
  {
    method: "GET",
    path: /^\/advisory\/([^/]+)$/,
    service: "llmAdvisory",
    upstream: (m) => `/advisory/${m[1]}`,
  },
  {
    method: "POST",
    path: "/advisory/request",
    service: "llmAdvisory",
    upstream: fixed("/advisory/request"),
    stamp: "requestedBy",
  },
  {
    method: "GET",
    path: "/advisory/admin/state",
    service: "llmAdvisory",
    upstream: fixed("/admin/state"),
    admin: true,
  },
  {
    method: "PUT",
    path: "/advisory/admin/state",
    service: "llmAdvisory",
    upstream: fixed("/admin/state"),
    admin: true,
    stamp: "updatedBy",
  },
  {
    method: "POST",
    path: "/advisory/admin/watchlist-brief",
    service: "llmAdvisory",
    upstream: fixed("/admin/watchlist-brief"),
    admin: true,
    stamp: "requestedBy",
  },
  {
    method: "POST",
    path: "/advisory/admin/trigger-worker",
    service: "llmAdvisory",
    upstream: fixed("/admin/trigger-worker"),
    admin: true,
  },
];

function requireAdmin(auth: AuthResult): Response | null {
  if (auth.user.role !== "admin") {
    return new Response(JSON.stringify({ error: "Admin role required" }), {
      status: 403,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
  return null;
}

function matchPath(pattern: string | RegExp, path: string): RegExpMatchArray | null {
  if (typeof pattern === "string") return pattern === path ? [path] : null;
  return path.match(pattern);
}

function findRoute(method: string, path: string): [Route, RegExpMatchArray] | null {
  for (const route of ROUTES) {
    const match = route.method === method ? matchPath(route.path, path) : null;
    if (match) return [route, match];
  }
  return null;
}

async function stampedRequest(req: Request, field: string, userId: string): Promise<Request> {
  const parsed = JSON.parse(await req.text()) as Record<string, unknown>;
  return new Request(req.url, {
    method: req.method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...parsed, [field]: userId }),
  });
}

async function authorise(
  req: Request,
  route: Route,
  ctx: GatewayContext
): Promise<AuthResult | Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth) || !route.admin) return auth;
  return requireAdmin(auth) ?? auth;
}

function upstreamRequest(req: Request, route: Route, auth: AuthResult): Promise<Request> {
  return route.stamp ? stampedRequest(req, route.stamp, auth.user.id) : Promise.resolve(req);
}

export async function handleAnalyticsRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  const found = findRoute(req.method, path);
  if (!found) return null;
  const [route, match] = found;

  const auth = await authorise(req, route, ctx);
  if (isResponse(auth)) return auth;

  const url = `${ctx.urls[route.service]}${route.upstream(match, new URL(req.url).search)}`;
  return PROXY[route.method](url, await upstreamRequest(req, route, auth));
}
