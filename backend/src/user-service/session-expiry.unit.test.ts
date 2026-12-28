import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { makeSessionExpiryRoute, type SessionExpiryDeps } from "./session-expiry.ts";

const END = new Date("2026-12-28T20:00:00.000Z");
const LATER = new Date("2026-12-29T04:00:00.000Z");

function deps(overrides: Partial<SessionExpiryDeps> = {}): SessionExpiryDeps {
  return {
    token: () => "tok",
    readExpiry: async () => END,
    extend: async () => LATER,
    cookie: (token) => `veta_user=${token}; Max-Age=28800`,
    ...overrides,
  };
}

const req = (method: string, path: string) => new Request(`http://users${path}`, { method });

test("[session-expiry] ignores other routes", () => {
  const route = makeSessionExpiryRoute(deps());
  assertEquals(route(req("GET", "/sessions/me")), null);
  assertEquals(route(req("GET", "/sessions/extend")), null);
});

test("[session-expiry] reports when the session ends", async () => {
  const reply = await makeSessionExpiryRoute(deps())(req("GET", "/sessions/expiry"));
  assertEquals(reply?.status, 200);
  assertEquals(reply?.body.expiresAt, END.toISOString());
});

test("[session-expiry] extends a live session and re-issues the cookie", async () => {
  const reply = await makeSessionExpiryRoute(deps())(req("POST", "/sessions/extend"));
  assertEquals(reply?.status, 200);
  assertEquals(reply?.body.expiresAt, LATER.toISOString());
  assertEquals(reply?.headers?.["Set-Cookie"], "veta_user=tok; Max-Age=28800");
});

test("[session-expiry] refuses without a live session", async () => {
  const noCookie = makeSessionExpiryRoute(deps({ token: () => null }));
  assertEquals((await noCookie(req("GET", "/sessions/expiry")))?.status, 401);
  const ended = makeSessionExpiryRoute(
    deps({ readExpiry: async () => null, extend: async () => null })
  );
  assertEquals((await ended(req("GET", "/sessions/expiry")))?.status, 401);
  assertEquals((await ended(req("POST", "/sessions/extend")))?.status, 401);
});
