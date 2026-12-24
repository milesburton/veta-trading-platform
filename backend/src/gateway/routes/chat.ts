import { CORS_HEADERS } from "#veta/http";
import { type AuthResult, type GatewayContext, isResponse } from "../context.ts";
import { forwardedCookieHeader, proxyGet, proxyPost } from "../proxy.ts";

/** Reading the compliance record: search, export and chain verification. */
const COMPLIANCE_ROLES = new Set(["compliance", "admin"]);

type Method = "GET" | "POST";
type Send = (
  req: Request,
  path: string,
  ctx: GatewayContext,
  auth: AuthResult
) => Promise<Response>;

interface ChatRoute {
  method: Method;
  path: RegExp;
  roles?: ReadonlySet<string>; // any signed-in role when absent
  send: Send;
}

const jsonResponse = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });

const stamps = (auth: AuthResult): Record<string, string> => ({
  actorId: auth.user.id,
  actorRole: auth.user.role,
  actorName: auth.user.name,
});

function stampedSearch(req: Request, auth: AuthResult): string {
  const qs = new URL(req.url).searchParams;
  for (const [k, v] of Object.entries(stamps(auth))) qs.set(k, v);
  return `?${qs.toString()}`;
}

async function bodyOf(req: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

interface DirectoryEntry {
  id: string;
  name: string;
  role: string;
  firm: string | null;
}

/** The caller's chat directory from user-service, or null if it could not be read. */
async function directory(req: Request, ctx: GatewayContext): Promise<DirectoryEntry[] | null> {
  const res = await fetch(`${ctx.urls.userService}/directory`, {
    headers: cookieHeaders(req),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  return res?.ok ? usersOf(res) : null;
}

const cookieHeaders = (req: Request): Record<string, string> => {
  const cookie = forwardedCookieHeader(req);
  return cookie ? { Cookie: cookie } : {};
};

async function usersOf(res: Response): Promise<DirectoryEntry[] | null> {
  const body = (await res.json().catch(() => null)) as { users?: DirectoryEntry[] } | null;
  return body?.users ?? null;
}

const getStamped: Send = (req, path, ctx, auth) =>
  proxyGet(`${ctx.urls.rfqService}${path}`, req, stampedSearch(req, auth));

const postStamped: Send = async (req, path, ctx, auth) => {
  const body = await bodyOf(req);
  if (!body) return jsonResponse({ error: "Invalid JSON body" }, 400);
  return proxyPost(
    `${ctx.urls.rfqService}${path}`,
    req,
    JSON.stringify({ ...body, ...stamps(auth) })
  );
};

const wantedIds = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw : []).map((m) => String((m as { id?: unknown })?.id ?? m));

/** New conversations: members are replaced with the caller's directory entries for them. */
const openConversation: Send = async (req, path, ctx, auth) => {
  const body = await bodyOf(req);
  if (!body) return jsonResponse({ error: "Invalid JSON body" }, 400);
  const known = await directory(req, ctx);
  if (!known) return jsonResponse({ error: "the user directory is unavailable" }, 502);
  const wanted = wantedIds(body.members);
  const members = known.filter((u) => wanted.includes(u.id));
  if (members.length !== new Set(wanted).size) {
    return jsonResponse({ error: "you cannot start a conversation with that person" }, 400);
  }
  const verified = JSON.stringify({ ...body, members, ...stamps(auth) });
  return proxyPost(`${ctx.urls.rfqService}${path}`, req, verified);
};

const listDirectory: Send = async (req, _path, ctx) => {
  const users = await directory(req, ctx);
  return users
    ? jsonResponse({ users }, 200)
    : jsonResponse({ error: "the user directory is unavailable" }, 502);
};

/** The CSV export keeps its file name, which proxyGet would drop. */
const exportCsv: Send = async (req, path, ctx, auth) => {
  const target = `${ctx.urls.rfqService}${path}${stampedSearch(req, auth)}`;
  const res = await fetch(target, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!res) return jsonResponse({ error: "rfq service unavailable" }, 502);
  return new Response(await res.arrayBuffer(), {
    status: res.status,
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "text/csv",
      "Content-Disposition": res.headers.get("Content-Disposition") ?? "attachment",
      ...CORS_HEADERS,
    },
  });
};

const ROUTES: ChatRoute[] = [
  { method: "GET", path: /^\/chat\/directory$/, send: listDirectory },
  { method: "GET", path: /^\/chat\/conversations$/, send: getStamped },
  { method: "POST", path: /^\/chat\/conversations$/, send: openConversation },
  { method: "GET", path: /^\/chat\/conversations\/([\w-]+)\/messages$/, send: getStamped },
  { method: "POST", path: /^\/chat\/conversations\/([\w-]+)\/(messages|read)$/, send: postStamped },
  {
    method: "POST",
    path: /^\/chat\/conversations\/([\w-]+)\/messages\/([\w-]+)\/rfq$/,
    send: postStamped,
  },
  { method: "POST", path: /^\/chat\/rfq\/([\w-]+)$/, send: postStamped },
  {
    method: "GET",
    path: /^\/chat\/compliance\/(messages|verify)$/,
    roles: COMPLIANCE_ROLES,
    send: getStamped,
  },
  { method: "GET", path: /^\/chat\/compliance\/export$/, roles: COMPLIANCE_ROLES, send: exportCsv },
];

const allowed = (route: ChatRoute, auth: AuthResult): boolean =>
  !route.roles || route.roles.has(auth.user.role);

/** Desk chat routes, proxied to the rfq service with the caller stamped as actor. */
export async function handleChatRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  const route = ROUTES.find((r) => r.method === req.method && r.path.test(path));
  if (!route) return null;
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  if (!allowed(route, auth)) return jsonResponse({ error: "forbidden" }, 403);
  return route.send(req, path, ctx, auth);
}

type GatewayRoute = (req: Request, path: string, ctx: GatewayContext) => Promise<Response | null>;

/** Tries the chat routes before `next`. */
export const withChatRoutes =
  (next: GatewayRoute): GatewayRoute =>
  async (req, path, ctx) =>
    (await handleChatRoute(req, path, ctx)) ?? next(req, path, ctx);
