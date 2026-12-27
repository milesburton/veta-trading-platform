import { CORS_HEADERS } from "#veta/http";
import { type GatewayContext, isResponse } from "../context.ts";

// user-service reads the caller from the veta_user cookie, which the generic
// service proxy does not forward. See /reference/api-gateway/.
const PREFIX = "/api/user-service";
const USER_SERVICE_PATH = /^\/api\/user-service\/(.+)$/;
// Pre-login paths stay on the generic proxy (PROXY_PUBLIC in gateway.ts).
const PUBLIC_PATH = /^\/api\/user-service\/(oauth\/|auth\/|personas$|health$)/;
const SESSION_PATHS: ReadonlySet<string> = new Set([
  "/api/user-service/sessions",
  "/api/user-service/sessions/me",
]);
const SESSION_COOKIE = "veta_user";
const TIMEOUT_MS = 8_000;

export function sessionCookie(req: Request): string | null {
  const part = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${SESSION_COOKIE}=`));
  return part ?? null;
}

function isProtectedPath(path: string): boolean {
  return USER_SERVICE_PATH.test(path) && !PUBLIC_PATH.test(path);
}

// Guests may only manage their own session; everything else needs a named role.
function guestBlocked(role: string, path: string): boolean {
  return role === "guest" && !SESSION_PATHS.has(path);
}

function upstreamHeaders(req: Request): Record<string, string> {
  const cookie = sessionCookie(req);
  const contentType = req.headers.get("content-type");
  return {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(contentType ? { "Content-Type": contentType } : {}),
  };
}

function relayHeaders(res: Response): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": res.headers.get("Content-Type") ?? "application/json",
    ...CORS_HEADERS,
  };
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) headers["Set-Cookie"] = setCookie;
  return headers;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });

async function forward(url: string, req: Request): Promise<Response> {
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    const res = await fetch(url, {
      method: req.method,
      headers: upstreamHeaders(req),
      body: hasBody ? await req.text() : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(await res.arrayBuffer(), {
      status: res.status,
      headers: relayHeaders(res),
    });
  } catch (err) {
    return json(502, { error: (err as Error).message });
  }
}

export async function handleUserServiceRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  if (!isProtectedPath(path)) return null;
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  if (guestBlocked(auth.user.role, path)) return json(403, { error: "forbidden" });
  const target = `${ctx.urls.userService}${path.slice(PREFIX.length)}${new URL(req.url).search}`;
  return forward(target, req);
}
