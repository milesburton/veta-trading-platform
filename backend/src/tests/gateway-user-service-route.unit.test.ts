import { afterEach, vi } from "vitest";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { GatewayContext } from "../gateway/context.ts";
import { handleUserServiceRoute, sessionCookie } from "../gateway/routes/user-service.ts";

const LOGOUT = "/api/user-service/sessions";
const ME = "/api/user-service/sessions/me";
const LIMITS = "/api/user-service/users/bob/limits";

interface Call {
  url: string;
  init: RequestInit;
}

function context(role: string | null): GatewayContext {
  return {
    urls: { userService: "http://user-service:5008" },
    requireAuth: () =>
      Promise.resolve(
        role === null
          ? new Response("{}", { status: 401 })
          : {
              user: { id: "u-1", name: "T", role, avatar_emoji: "x" },
              limits: { max_order_qty: 1, max_daily_notional: 1, allowed_strategies: [] },
            }
      ),
  } as unknown as GatewayContext;
}

function request(method: string, path: string, cookie = "", body?: string): Request {
  const headers: Record<string, string> = { cookie };
  if (body) headers["content-type"] = "application/json";
  return new Request(`http://gw${path}`, { method, headers, body });
}

function stubUserService(res: () => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(res());
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("[user-service route] leaves other services and pre-login paths to the generic proxy", async () => {
  const paths = [
    "/api/journal/orders",
    "/api/user-service",
    "/api/user-service/oauth/token",
    "/api/user-service/auth/register",
    "/api/user-service/personas",
    "/api/user-service/health",
  ];
  const results = await Promise.all(
    paths.map((p) => handleUserServiceRoute(request("GET", p), p, context("admin")))
  );
  assertEquals(
    results,
    paths.map(() => null)
  );
});

test("[user-service route] rejects anonymous callers without calling the user service", async () => {
  const calls = stubUserService(() => new Response("{}"));
  const logout = await handleUserServiceRoute(request("DELETE", LOGOUT), LOGOUT, context(null));
  const limits = await handleUserServiceRoute(request("GET", LIMITS), LIMITS, context(null));
  assertEquals([logout?.status, limits?.status], [401, 401]);
  assertEquals(calls.length, 0);
});

test("[user-service route] guests may manage their session but nothing else", async () => {
  stubUserService(() => new Response("{}", { status: 200 }));
  const me = await handleUserServiceRoute(request("GET", ME), ME, context("guest"));
  const limits = await handleUserServiceRoute(request("GET", LIMITS), LIMITS, context("guest"));
  assertEquals([me?.status, limits?.status], [200, 403]);
});

test("[user-service route] logout forwards only the session cookie and relays Set-Cookie", async () => {
  const calls = stubUserService(
    () =>
      new Response('{"success":true}', {
        status: 200,
        headers: { "Content-Type": "application/json", "Set-Cookie": "veta_user=; Max-Age=0" },
      })
  );
  const req = request("DELETE", LOGOUT, "theme=dark; veta_user=tok-1; veta_oidc_state=s");
  const res = await handleUserServiceRoute(req, LOGOUT, context("trader"));
  const [call] = calls;
  assertEquals(call.url, "http://user-service:5008/sessions");
  assertEquals(call.init.method, "DELETE");
  assertEquals(call.init.headers, { Cookie: "veta_user=tok-1" });
  assertEquals(call.init.body, "");
  assertEquals(res?.status, 200);
  assertEquals(res?.headers.get("set-cookie"), "veta_user=; Max-Age=0");
});

test("[user-service route] forwards the body, content type and query string", async () => {
  const calls = stubUserService(() => new Response('{"success":true}', { status: 200 }));
  const body = JSON.stringify({ max_order_qty: 10 });
  const path = `${LIMITS}`;
  const req = new Request(`http://gw${path}?x=1`, {
    method: "PUT",
    headers: { cookie: "veta_user=tok-1", "content-type": "application/json" },
    body,
  });
  const res = await handleUserServiceRoute(req, path, context("admin"));
  const [call] = calls;
  assertEquals(call.url, "http://user-service:5008/users/bob/limits?x=1");
  assertEquals(call.init.method, "PUT");
  assertEquals(call.init.body, body);
  assertEquals(call.init.headers, {
    Cookie: "veta_user=tok-1",
    "Content-Type": "application/json",
  });
  assertEquals(res?.status, 200);
});

test("[user-service route] GET sends no body and passes the profile through", async () => {
  const calls = stubUserService(() => new Response('{"id":"u-1"}', { status: 200 }));
  const res = await handleUserServiceRoute(
    request("GET", ME, "veta_user=tok-1"),
    ME,
    context("trader")
  );
  const [call] = calls;
  assertEquals(call.url, "http://user-service:5008/sessions/me");
  assertEquals(call.init.body, undefined);
  assertEquals(await res?.json(), { id: "u-1" });
});

test("[user-service route] returns 502 when the user service is unreachable", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("connection refused")));
  const res = await handleUserServiceRoute(
    request("GET", ME, "veta_user=t"),
    ME,
    context("trader")
  );
  assertEquals(res?.status, 502);
});

test("[user-service route] sessionCookie picks veta_user out of the cookie header", () => {
  assertEquals(sessionCookie(request("GET", ME, "a=1; veta_user=abc")), "veta_user=abc");
  assertEquals(sessionCookie(request("GET", ME, "veta_users=x")), null);
  assertEquals(sessionCookie(new Request("http://gw/")), null);
});
