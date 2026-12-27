import { CORS_HEADERS } from "#veta/http";
import { type GatewayContext, isResponse } from "../context.ts";

// The generic GET/DELETE proxy forwards no cookies and drops Set-Cookie, so the
// session routes get their own hop. See /reference/api-gateway/.
const SESSION_ROUTES = new Map([
  ["/api/user-service/sessions", { method: "DELETE", target: "/sessions" }],
  ["/api/user-service/sessions/me", { method: "GET", target: "/sessions/me" }],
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

function relayHeaders(res: Response): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": res.headers.get("Content-Type") ?? "application/json",
    ...CORS_HEADERS,
  };
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) headers["Set-Cookie"] = setCookie;
  return headers;
}

async function forwardSession(url: string, req: Request): Promise<Response> {
  const cookie = sessionCookie(req);
  try {
    const res = await fetch(url, {
      method: req.method,
      headers: cookie ? { Cookie: cookie } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(await res.arrayBuffer(), {
      status: res.status,
      headers: relayHeaders(res),
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 502,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
}

export async function handleSessionRoute(
  req: Request,
  path: string,
  ctx: GatewayContext
): Promise<Response | null> {
  const route = SESSION_ROUTES.get(path);
  if (!route || route.method !== req.method) return null;
  const auth = await ctx.requireAuth(req);
  if (isResponse(auth)) return auth;
  return forwardSession(`${ctx.urls.userService}${route.target}`, req);
}
