import { CORS_HEADERS } from "#veta/http";
import { type AuthResult, type GatewayContext, isResponse } from "../context.ts";
import { proxyGet, proxyPost, proxyPut } from "../proxy.ts";

const RECORD_VIEWERS = new Set(["admin", "compliance"]);
const SELLSIDE_VIEWERS = new Set(["sales", "admin", "compliance"]);
const SALES_ROLES = new Set(["sales", "admin"]);
const RFQ_CLIENT_ROLES = new Set(["external-client", "sales", "admin"]);

type Method = "GET" | "POST" | "PUT";
type Send = (req: Request, target: string, auth: AuthResult) => Promise<Response>;

interface RfqRoute {
  method: Method;
  path: RegExp;
  roles?: ReadonlySet<string>; // any signed-in role when absent
  send: Send;
}

/** The body with identity fields set from the session, so a client cannot speak for someone else. */
async function stampedBody(req: Request, stamps: Record<string, string>): Promise<string> {
  const body: unknown = await req.json().catch(() => null);
  const fields = typeof body === "object" && body !== null && !Array.isArray(body) ? body : {};
  return JSON.stringify({ ...fields, ...stamps });
}

const actorStamps = ({ user }: AuthResult) => ({ actorId: user.id, actorRole: user.role });

const post =
  (stamps: (auth: AuthResult) => Record<string, string>): Send =>
  async (req, target, auth) =>
    proxyPost(target, req, await stampedBody(req, stamps(auth)));

const put =
  (stamps: (auth: AuthResult) => Record<string, string>): Send =>
  async (req, target, auth) =>
    proxyPut(target, req, await stampedBody(req, stamps(auth)));

/** A GET narrowed to the caller's own records unless their role is one of `seeAll`. */
const scopedGet =
  (seeAll: ReadonlySet<string>): Send =>
  (req, target, auth) => {
    const qs = new URL(req.url).searchParams;
    if (!seeAll.has(auth.user.role)) qs.set("userId", auth.user.id);
    return proxyGet(target, req, qs.toString());
  };

const plainGet: Send = (req, target) => proxyGet(target, req);

const ROUTES: RfqRoute[] = [
  { method: "GET", path: /^\/rfq\/stats$/, send: plainGet },
  { method: "GET", path: /^\/rfq$/, send: scopedGet(RECORD_VIEWERS) },
  // Sales and admins may raise an RFQ for a named client; a client only for themselves.
  {
    method: "POST",
    path: /^\/rfq\/sellside$/,
    roles: RFQ_CLIENT_ROLES,
    send: post(({ user }): Record<string, string> =>
      user.role === "external-client" ? { clientUserId: user.id } : {}
    ),
  },
  { method: "GET", path: /^\/rfq\/sellside$/, send: scopedGet(SELLSIDE_VIEWERS) },
  { method: "GET", path: /^\/rfq\/sellside\/stats$/, send: plainGet },
  { method: "GET", path: /^\/rfq\/sellside\/([^/]+)$/, send: scopedGet(SELLSIDE_VIEWERS) },
  {
    method: "PUT",
    path: /^\/rfq\/sellside\/([^/]+)\/(route|markup)$/,
    roles: SALES_ROLES,
    send: put(({ user }) => ({ salesUserId: user.id })),
  },
  {
    method: "PUT",
    path: /^\/rfq\/sellside\/([^/]+)\/confirm$/,
    roles: RFQ_CLIENT_ROLES,
    send: put(({ user }) => ({ clientUserId: user.id })),
  },
  {
    method: "PUT",
    path: /^\/rfq\/sellside\/([^/]+)\/reject$/,
    roles: RFQ_CLIENT_ROLES,
    send: put((auth) => ({ ...actorStamps(auth), rejectedBy: auth.user.id })),
  },
  // After the sell-side routes: "sellside" is not an RFQ id.
  { method: "GET", path: /^\/rfq\/([^/]+)$/, send: scopedGet(RECORD_VIEWERS) },
  { method: "POST", path: /^\/rfq\/([^/]+)\/execute$/, send: post(actorStamps) },
];

const forbidden = (): Response =>
  new Response(JSON.stringify({ error: "forbidden" }), {
    status: 403,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });

async function serve(
  route: RfqRoute,
  req: Request,
  target: string,
  ctx: GatewayContext
): Promise<Response> {
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  const allowed = route.roles?.has(auth.user.role) ?? true;
  return allowed ? route.send(req, target, auth) : forbidden();
}

/** The dealer and sell-side RFQ routes, or null when the request is not one of them. */
export async function handleRfqRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  const route = ROUTES.find((r) => r.method === req.method && r.path.test(path));
  return route ? serve(route, req, `${ctx.urls.rfqService}${path}`, ctx) : null;
}

type GatewayRoute = (req: Request, path: string, ctx: GatewayContext) => Promise<Response | null>;

/** Tries the RFQ routes before `next`. */
export const withRfqRoutes =
  (next: GatewayRoute): GatewayRoute =>
  async (req, path, ctx) =>
    (await handleRfqRoute(req, path, ctx)) ?? next(req, path, ctx);
