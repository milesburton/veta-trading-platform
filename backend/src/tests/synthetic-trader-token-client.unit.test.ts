import { test } from "#veta/test";
import { assertEquals, assertRejects } from "#veta/test-assert";
import { TokenClient } from "../synthetic-trader/token-client.ts";

const realFetch = globalThis.fetch;

// Answers authorize and token like the user service; any other call goes to `other`.
function fakeOAuth(nextToken: () => string, other: (init?: RequestInit) => Response) {
  const routes: Record<string, () => Response> = {
    "/oauth/authorize": () => new Response(JSON.stringify({ code: "c" }), { status: 200 }),
    "/oauth/token": () =>
      new Response(JSON.stringify({ access_token: nextToken() }), { status: 200 }),
  };
  return (async (url: string | URL, init?: RequestInit) => {
    const route = routes[new URL(String(url)).pathname];
    return route ? route() : other(init);
  }) as typeof fetch;
}

test("[synthetic-trader-token-client] acquire performs authorize then token exchange and returns access_token", async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : {};
    calls.push({ url: String(url), body });
    if (String(url).endsWith("/oauth/authorize")) {
      return new Response(JSON.stringify({ code: "test-code" }), { status: 200 });
    }
    if (String(url).endsWith("/oauth/token")) {
      return new Response(JSON.stringify({ access_token: "test-token" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  try {
    const client = new TokenClient({
      userServiceUrl: "http://user-service:5008",
      clientId: "veta-automation",
      username: "synthetic-trader-1",
      password: "secret",
    });
    const token = await client.acquire();
    assertEquals(token, "test-token");
    assertEquals(calls.length, 2);
    assertEquals(calls[0].url, "http://user-service:5008/oauth/authorize");
    assertEquals(calls[0].body.client_id, "veta-automation");
    assertEquals(calls[0].body.username, "synthetic-trader-1");
    assertEquals(calls[0].body.code_challenge_method, "S256");
    assertEquals(calls[1].url, "http://user-service:5008/oauth/token");
    assertEquals(calls[1].body.code, "test-code");
    assertEquals(calls[1].body.grant_type, "authorization_code");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("[synthetic-trader-token-client] acquire throws when authorize fails", async () => {
  globalThis.fetch = (() =>
    Promise.resolve(new Response("bad request", { status: 400 }))) as typeof fetch;
  try {
    const client = new TokenClient({
      userServiceUrl: "http://user-service:5008",
      clientId: "veta-automation",
      username: "synthetic-trader-1",
      password: "secret",
    });
    await assertRejects(() => client.acquire());
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("[synthetic-trader-token-client] acquire throws when token exchange returns no access_token", async () => {
  globalThis.fetch = (async (url: string | URL) => {
    if (String(url).endsWith("/oauth/authorize")) {
      return new Response(JSON.stringify({ code: "test-code" }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;
  try {
    const client = new TokenClient({
      userServiceUrl: "http://user-service:5008",
      clientId: "veta-automation",
      username: "synthetic-trader-1",
      password: "secret",
    });
    await assertRejects(() => client.acquire());
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("[synthetic-trader-token-client] skips scheduled refreshes while paused, refreshNow still works", async () => {
  let issued = 0;
  globalThis.fetch = (async (url: string | URL) =>
    String(url).endsWith("/oauth/authorize")
      ? new Response(JSON.stringify({ code: "c" }), { status: 200 })
      : new Response(JSON.stringify({ access_token: `t${++issued}` }), {
          status: 200,
        })) as typeof fetch;
  const tokens: string[] = [];
  const client = new TokenClient({
    userServiceUrl: "http://user-service:5008",
    clientId: "veta-automation",
    username: "synthetic-trader-1",
    password: "secret",
    refreshIntervalMs: 10,
  });
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    client.start(
      (t) => tokens.push(t),
      () => false
    );
    await settle(60);
    assertEquals(tokens, ["t1"]);
    client.refreshNow();
    await settle(20);
    assertEquals(tokens, ["t1", "t2"]);
  } finally {
    client.stop();
    globalThis.fetch = realFetch;
  }
});

test("[synthetic-trader-token-client] a refresh revokes the previous session, not the new one", async () => {
  let issued = 0;
  const revoked: string[] = [];
  globalThis.fetch = fakeOAuth(
    () => `t${++issued}`,
    (init) => {
      revoked.push((new Headers(init?.headers).get("cookie") ?? "").replace("veta_user=", ""));
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
  );
  const tokens: string[] = [];
  const client = new TokenClient({
    userServiceUrl: "http://user-service:5008",
    clientId: "veta-automation",
    username: "synthetic-trader-1",
    password: "secret",
    refreshIntervalMs: 60_000,
  });
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    client.start((t) => tokens.push(t));
    await settle(20);
    assertEquals(revoked, []);
    client.refreshNow();
    await settle(20);
    client.refreshNow();
    await settle(20);
    assertEquals(tokens, ["t1", "t2", "t3"]);
    assertEquals(revoked, ["t1", "t2"]);
  } finally {
    client.stop();
    globalThis.fetch = realFetch;
  }
});

test("[synthetic-trader-token-client] a failed revoke does not stop the new token being used", async () => {
  let issued = 0;
  globalThis.fetch = fakeOAuth(
    () => `t${++issued}`,
    () => new Response("boom", { status: 500 })
  );
  const tokens: string[] = [];
  const client = new TokenClient({
    userServiceUrl: "http://user-service:5008",
    clientId: "veta-automation",
    username: "synthetic-trader-1",
    password: "secret",
    refreshIntervalMs: 60_000,
  });
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    client.start((t) => tokens.push(t));
    await settle(20);
    client.refreshNow();
    await settle(20);
    assertEquals(tokens, ["t1", "t2"]);
    await assertRejects(() => client.revoke("t1"));
  } finally {
    client.stop();
    globalThis.fetch = realFetch;
  }
});
