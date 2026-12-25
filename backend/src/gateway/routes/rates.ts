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
/** Running the post-trade lifecycle by hand (exercise, expiry, maturity, settlement). */
const ADMIN_ROLES = new Set(["admin"]);
/** Rates RFQs: desk roles and external clients may ask; the service shows each only its own. */
const RFQ_VIEW_ROLES = new Set([...VIEW_ROLES, "external-client"]);
const RFQ_ASK_ROLES = new Set(["trader", "sales", "admin", "external-client"]);

type Method = "GET" | "POST" | "PUT";

interface RatesRoute {
  method: Method;
  path: RegExp;
  roles: ReadonlySet<string>;
  stampTrader?: boolean;
  /** Sets actorId and actorRole (body or query) from the session, overwriting the client's. */
  stampActor?: boolean;
}

const ROUTES: RatesRoute[] = [
  { method: "GET", path: /^\/rates\/catalogue$/, roles: VIEW_ROLES },
  { method: "POST", path: /^\/rates\/price$/, roles: VIEW_ROLES },
  { method: "GET", path: /^\/rates\/trades$/, roles: VIEW_ROLES },
  { method: "POST", path: /^\/rates\/trades$/, roles: BOOK_ROLES, stampTrader: true },
  { method: "GET", path: /^\/rates\/positions$/, roles: VIEW_ROLES },
  { method: "GET", path: /^\/rates\/trades\/([\w-]+)$/, roles: VIEW_ROLES },
  { method: "PUT", path: /^\/rates\/trades\/([\w-]+)\/cancel$/, roles: BOOK_ROLES },
  { method: "GET", path: /^\/rates\/trades\/([\w-]+)\/confirmation$/, roles: VIEW_ROLES },
  {
    method: "PUT",
    path: /^\/rates\/trades\/([\w-]+)\/confirmation\/affirm$/,
    roles: BOOK_ROLES,
    stampActor: true,
  },
  { method: "POST", path: /^\/rates\/lifecycle\/run$/, roles: ADMIN_ROLES },
  { method: "GET", path: /^\/rates\/rfq\/dealers$/, roles: RFQ_VIEW_ROLES },
  { method: "GET", path: /^\/rates\/rfq$/, roles: RFQ_VIEW_ROLES, stampActor: true },
  { method: "POST", path: /^\/rates\/rfq$/, roles: RFQ_ASK_ROLES, stampActor: true },
  { method: "GET", path: /^\/rates\/rfq\/([\w-]+)$/, roles: RFQ_VIEW_ROLES, stampActor: true },
  {
    method: "POST",
    path: /^\/rates\/rfq\/([\w-]+)\/(execute|counter|pass)$/,
    roles: RFQ_ASK_ROLES,
    stampActor: true,
  },
  {
    method: "POST",
    path: /^\/rates\/rfq\/([\w-]+)\/(desk-quote|desk-decline|desk-counter)$/,
    roles: BOOK_ROLES,
    stampActor: true,
  },
];

const forbidden = (): Response =>
  new Response(JSON.stringify({ error: "forbidden" }), {
    status: 403,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });

/** Fields the gateway sets from the session, so a client cannot speak for someone else. */
function stampsFor(route: RatesRoute, auth: AuthResult): Record<string, string> {
  return {
    ...(route.stampTrader ? { traderId: auth.user.id } : {}),
    ...(route.stampActor ? { actorId: auth.user.id, actorRole: auth.user.role } : {}),
  };
}

/** The body with the stamped fields set; anything that is not a JSON object passes unchanged. */
async function stamped(req: Request, stamps: Record<string, string>): Promise<string> {
  const text = await req.text();
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null) return text;
    return JSON.stringify({ ...body, ...stamps });
  } catch {
    return text;
  }
}

function stampedSearch(req: Request, stamps: Record<string, string>): string {
  const qs = new URL(req.url).searchParams;
  for (const [k, v] of Object.entries(stamps)) qs.set(k, v);
  return `?${qs.toString()}`;
}

type Sender = (target: string, req: Request, stamps: Record<string, string>) => Promise<Response>;

const SENDERS: Record<Method, Sender> = {
  GET: (target, req, stamps) => proxyGet(target, req, stampedSearch(req, stamps)),
  POST: async (target, req, stamps) => proxyPost(target, req, await stamped(req, stamps)),
  PUT: async (target, req, stamps) => proxyPut(target, req, await stamped(req, stamps)),
};

const forward = (route: RatesRoute, req: Request, target: string, auth: AuthResult) =>
  SENDERS[route.method](target, req, stampsFor(route, auth));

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
