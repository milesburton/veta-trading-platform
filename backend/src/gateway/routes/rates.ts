import { CORS_HEADERS } from "#veta/http";
import { type AuthResult, type GatewayContext, isResponse } from "../context.ts";
import { proxyGet, proxyPost, proxyPut } from "../proxy.ts";

/** The internal rates book: every desk role may read it, external clients may not. */
const VIEW_ROLES = new Set([
  "trader",
  "desk-head",
  "risk-manager",
  "admin",
  "compliance",
  "sales",
  "oncall",
  "viewer",
]);
/** Booking and cancelling trades. */
const BOOK_ROLES = new Set(["trader", "sales", "admin"]);

type Method = "GET" | "POST" | "PUT";

interface RatesRoute {
  method: Method;
  path: RegExp;
  roles: ReadonlySet<string>;
  stampTrader?: boolean;
}

const ROUTES: RatesRoute[] = [
  { method: "GET", path: /^\/rates\/catalogue$/, roles: VIEW_ROLES },
  { method: "POST", path: /^\/rates\/price$/, roles: VIEW_ROLES },
  { method: "GET", path: /^\/rates\/trades$/, roles: VIEW_ROLES },
  { method: "POST", path: /^\/rates\/trades$/, roles: BOOK_ROLES, stampTrader: true },
  { method: "GET", path: /^\/rates\/positions$/, roles: VIEW_ROLES },
  { method: "GET", path: /^\/rates\/trades\/([\w-]+)$/, roles: VIEW_ROLES },
  { method: "PUT", path: /^\/rates\/trades\/([\w-]+)\/cancel$/, roles: BOOK_ROLES },
];

const forbidden = (): Response =>
  new Response(JSON.stringify({ error: "forbidden" }), {
    status: 403,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });

/** The body with traderId set to the caller, so a trade is always booked to who sent it. */
async function stamped(req: Request, auth: AuthResult): Promise<string> {
  const text = await req.text();
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null) return text;
    return JSON.stringify({ ...body, traderId: auth.user.id });
  } catch {
    return text;
  }
}

async function forward(
  route: RatesRoute,
  req: Request,
  target: string,
  auth: AuthResult
): Promise<Response> {
  if (route.method === "GET") return proxyGet(target, req);
  const body = route.stampTrader ? await stamped(req, auth) : undefined;
  return route.method === "POST" ? proxyPost(target, req, body) : proxyPut(target, req, body);
}

/** Rates book routes, proxied to the rfq service. */
export async function handleRatesRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  const route = ROUTES.find((r) => r.method === req.method && r.path.test(path));
  if (!route) return null;
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  if (!route.roles.has(auth.user.role)) return forbidden();
  return forward(route, req, `${ctx.urls.rfqService}${path}`, auth);
}

type GatewayRoute = (req: Request, path: string, ctx: GatewayContext) => Promise<Response | null>;

/** Tries the rates routes before `next`. */
export const withRatesRoutes =
  (next: GatewayRoute): GatewayRoute =>
  async (req, path, ctx) =>
    (await handleRatesRoute(req, path, ctx)) ?? next(req, path, ctx);
