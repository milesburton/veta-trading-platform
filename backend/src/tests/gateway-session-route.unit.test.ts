import { afterEach, vi } from "vitest";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { GatewayContext } from "../gateway/context.ts";
import { handleSessionRoute, sessionCookie } from "../gateway/routes/session.ts";

const LOGOUT = "/api/user-service/sessions";
const ME = "/api/user-service/sessions/me";

interface Call {
  url: string;
  init: RequestInit;
}

function context(authenticated: boolean): GatewayContext {
  return {
    urls: { userService: "http://user-service:5008" },
    requireAuth: () =>
      Promise.resolve(
        authenticated
          ? {
              user: { id: "u-1", name: "T", role: "trader", avatar_emoji: "x" },
              limits: { max_order_qty: 1, max_daily_notional: 1, allowed_strategies: [] },
            }
          : new Response("{}", { status: 401 })
      ),
  } as unknown as GatewayContext;
}

function request(method: string, path: string, cookie = ""): Request {
  return new Request(`http://gw${path}`, { method, headers: { cookie } });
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

test("[session] ignores other paths and the wrong method", async () => {
  assertEquals(await handleSessionRoute(request("GET", LOGOUT), LOGOUT, context(true)), null);
  assertEquals(await handleSessionRoute(request("DELETE", ME), ME, context(true)), null);
  const users = "/api/user-service/users";
  assertEquals(await handleSessionRoute(request("DELETE", users), users, context(true)), null);
});

test("[session] rejects anonymous callers without calling the user service", async () => {
  const calls = stubUserService(() => new Response("{}"));
  assertEquals(
    (await handleSessionRoute(request("DELETE", LOGOUT), LOGOUT, context(false)))?.status,
    401
  );
  assertEquals((await handleSessionRoute(request("GET", ME), ME, context(false)))?.status, 401);
  assertEquals(calls.length, 0);
});

test("[session] logout forwards only the session cookie and relays the clearing Set-Cookie", async () => {
  const calls = stubUserService(
    () =>
      new Response('{"success":true}', {
        status: 200,
        headers: { "Content-Type": "application/json", "Set-Cookie": "veta_user=; Max-Age=0" },
      })
  );
  const req = request("DELETE", LOGOUT, "theme=dark; veta_user=tok-1; veta_oidc_state=s");
  const res = await handleSessionRoute(req, LOGOUT, context(true));
  const [call] = calls;
  assertEquals(calls.length, 1);
  assertEquals(call.url, "http://user-service:5008/sessions");
  assertEquals(call.init.method, "DELETE");
  assertEquals(call.init.headers, { Cookie: "veta_user=tok-1" });
  assertEquals(res?.status, 200);
  assertEquals(res?.headers.get("set-cookie"), "veta_user=; Max-Age=0");
});

test("[session] sessions/me forwards the session cookie and returns the profile", async () => {
  const calls = stubUserService(() => new Response('{"id":"u-1"}', { status: 200 }));
  const res = await handleSessionRoute(request("GET", ME, "veta_user=tok-1"), ME, context(true));
  const [call] = calls;
  assertEquals(call.url, "http://user-service:5008/sessions/me");
  assertEquals(call.init.method, "GET");
  assertEquals(call.init.headers, { Cookie: "veta_user=tok-1" });
  assertEquals(res?.status, 200);
  assertEquals(await res?.json(), { id: "u-1" });
});

test("[session] returns 502 when the user service is unreachable", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("connection refused")));
  const res = await handleSessionRoute(
    request("DELETE", LOGOUT, "veta_user=t"),
    LOGOUT,
    context(true)
  );
  assertEquals(res?.status, 502);
});

test("[session] sessionCookie picks veta_user out of the cookie header", () => {
  assertEquals(sessionCookie(request("GET", ME, "a=1; veta_user=abc")), "veta_user=abc");
  assertEquals(sessionCookie(request("GET", ME, "veta_users=x")), null);
  assertEquals(sessionCookie(new Request("http://gw/")), null);
});
