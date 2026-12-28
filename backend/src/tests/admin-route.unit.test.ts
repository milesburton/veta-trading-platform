import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { GatewayContext } from "../gateway/context.ts";
import { LoadAgent } from "../gateway/load-agent.ts";
import { handleAdminRoute, testTraderIds } from "../gateway/routes/admin.ts";

const realFetch = globalThis.fetch;
const realLoadTestUserIds = process.env.LOAD_TEST_USER_IDS;

function restoreEnv() {
  if (realLoadTestUserIds === undefined) delete process.env["LOAD_TEST_USER_IDS"];
  else process.env["LOAD_TEST_USER_IDS"] = realLoadTestUserIds;
}

function makeFakeProducer() {
  return {
    send: () => Promise.resolve(),
    isReady: () => true,
  } as unknown as GatewayContext["producer"];
}

function makeContext(role = "trader", overrides: Partial<GatewayContext> = {}): GatewayContext {
  const ctx: Record<string, unknown> = {
    requireAuth: (_req: Request) =>
      Promise.resolve({ user: { id: "u-1", name: "Test User", role, avatar_emoji: "🧪" } }),
    producer: makeFakeProducer(),
    publishAccessEvent: () => {},
    urls: { marketSim: "http://market-sim.example" },
    loadAgent: new LoadAgent({
      producer: makeFakeProducer(),
      refPriceFor: () => 100,
      publishAccessEvent: () => {},
    }),
    ...overrides,
  };
  return ctx as unknown as GatewayContext;
}

function unauthContext(): GatewayContext {
  const ctx: Record<string, unknown> = {
    requireAuth: (_req: Request) =>
      Promise.resolve(new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })),
  };
  return ctx as unknown as GatewayContext;
}

test("testTraderIds parses a comma-separated env var, trimming whitespace", () => {
  process.env["LOAD_TEST_USER_IDS"] = " u-1, u-2 ,u-3";
  try {
    assertEquals(testTraderIds(), ["u-1", "u-2", "u-3"]);
  } finally {
    restoreEnv();
  }
});

test("testTraderIds returns an empty array when unset", () => {
  delete process.env["LOAD_TEST_USER_IDS"];
  try {
    assertEquals(testTraderIds(), []);
  } finally {
    restoreEnv();
  }
});

test("handleAdminRoute returns null for unrecognised paths", () => {
  const result = handleAdminRoute(new Request("http://localhost/nope"), "/nope", makeContext());
  assertEquals(result, null);
});

test("handleAdminRoute returns null for a recognised path with the wrong method", () => {
  const result = handleAdminRoute(
    new Request("http://localhost/load-test", { method: "GET" }),
    "/load-test",
    makeContext()
  );
  assertEquals(result, null);
});

test("handleAdminRoute dispatches GET /admin/market-hours", async () => {
  const fetchSpy = () =>
    Promise.resolve(new Response(JSON.stringify({ assetClasses: {} }), { status: 200 }));
  globalThis.fetch = fetchSpy as typeof fetch;
  try {
    const result = handleAdminRoute(
      new Request("http://localhost/admin/market-hours"),
      "/admin/market-hours",
      makeContext("admin")
    );
    const res = await result;
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("handleAdminRoute dispatches POST /load-gen/start, /status, /stop", async () => {
  const ctx = makeContext("oncall");

  const startResult = handleAdminRoute(
    new Request("http://localhost/load-gen/start", { method: "POST" }),
    "/load-gen/start",
    ctx
  );
  const startRes = await startResult;
  if (!startRes) throw new Error("expected a start response");
  assertEquals(startRes.status, 200);

  const statusResult = handleAdminRoute(
    new Request("http://localhost/load-gen/status"),
    "/load-gen/status",
    ctx
  );
  const statusRes = await statusResult;
  if (!statusRes) throw new Error("expected a status response");
  assertEquals(statusRes.status, 200);

  const stopResult = handleAdminRoute(
    new Request("http://localhost/load-gen/stop", { method: "POST" }),
    "/load-gen/stop",
    ctx
  );
  const stopRes = await stopResult;
  if (!stopRes) throw new Error("expected a stop response");
  assertEquals(stopRes.status, 200);
});

test("/load-gen/start returns 409 on a double-start", async () => {
  const ctx = makeContext("oncall");
  const first = await handleAdminRoute(
    new Request("http://localhost/load-gen/start", { method: "POST" }),
    "/load-gen/start",
    ctx
  );
  if (!first) throw new Error("expected a first response");
  assertEquals(first.status, 200);

  const second = await handleAdminRoute(
    new Request("http://localhost/load-gen/start", { method: "POST" }),
    "/load-gen/start",
    ctx
  );
  if (!second) throw new Error("expected a second response");
  assertEquals(second.status, 409);
  ctx.loadAgent.stop({ userId: "u-1", role: "oncall" });
});

test("/admin/market-hours rejects non-admin roles", async () => {
  const result = handleAdminRoute(
    new Request("http://localhost/admin/market-hours"),
    "/admin/market-hours",
    makeContext("trader")
  );
  const res = await result;
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 403);
});

test("GET /synthetic-instruments is open to any signed-in role", async () => {
  const seen: string[] = [];
  globalThis.fetch = ((url: string) => {
    seen.push(String(url));
    return Promise.resolve(new Response(JSON.stringify({ enabled: true }), { status: 200 }));
  }) as typeof fetch;
  try {
    const res = await handleAdminRoute(
      new Request("http://localhost/synthetic-instruments"),
      "/synthetic-instruments",
      makeContext("trader")
    );
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 200);
    assertEquals(await res.json(), { enabled: true });
    assertEquals(seen.length, 1);
    assert(seen[0].endsWith("/admin/synthetic-instruments"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("PUT /synthetic-instruments is not routed; changing it stays admin-only", () => {
  const result = handleAdminRoute(
    new Request("http://localhost/synthetic-instruments", { method: "PUT", body: "{}" }),
    "/synthetic-instruments",
    makeContext("admin")
  );
  assertEquals(result, null);
});

test("/admin/synthetic-instruments rejects non-admin roles", async () => {
  const res = await handleAdminRoute(
    new Request("http://localhost/admin/synthetic-instruments"),
    "/admin/synthetic-instruments",
    makeContext("trader")
  );
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 403);
});

test("PUT /admin/synthetic-instruments refuses a body that is not a JSON object", async () => {
  const res = await handleAdminRoute(
    new Request("http://localhost/admin/synthetic-instruments", { method: "PUT", body: "[1]" }),
    "/admin/synthetic-instruments",
    makeContext("admin")
  );
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 400);
});

test("PUT /admin/synthetic-instruments forwards the change with who made it", async () => {
  const bodies: string[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return Promise.resolve(new Response(JSON.stringify({ enabled: false }), { status: 200 }));
  }) as typeof fetch;
  try {
    const res = await handleAdminRoute(
      new Request("http://localhost/admin/synthetic-instruments", {
        method: "PUT",
        body: JSON.stringify({ enabled: false }),
      }),
      "/admin/synthetic-instruments",
      makeContext("admin")
    );
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 200);
    assertEquals(JSON.parse(bodies[0]).enabled, false);
    assert(typeof JSON.parse(bodies[0]).updatedBy === "string");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("/load-gen/start rejects roles below admin/oncall", async () => {
  const result = handleAdminRoute(
    new Request("http://localhost/load-gen/start", { method: "POST" }),
    "/load-gen/start",
    makeContext("trader")
  );
  const res = await result;
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 403);
});

test("/load-gen/status rejects an unauthenticated request", async () => {
  const result = handleAdminRoute(
    new Request("http://localhost/load-gen/status"),
    "/load-gen/status",
    unauthContext()
  );
  const res = await result;
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 401);
});

test("/admin/market-hours returns 502 when market-sim is unreachable", async () => {
  globalThis.fetch = (() => Promise.reject(new Error("connection refused"))) as typeof fetch;
  try {
    const result = handleAdminRoute(
      new Request("http://localhost/admin/market-hours", { method: "PUT", body: "{}" }),
      "/admin/market-hours",
      makeContext("admin")
    );
    const res = await result;
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 502);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("/market-hours lets any authenticated role read the market-hours mode", async () => {
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({ assetClasses: {} }), { status: 200 })
    )) as typeof fetch;
  try {
    const res = await handleAdminRoute(
      new Request("http://localhost/market-hours"),
      "/market-hours",
      makeContext("trader")
    );
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("/market-hours rejects an unauthenticated request", async () => {
  const res = await handleAdminRoute(
    new Request("http://localhost/market-hours"),
    "/market-hours",
    unauthContext()
  );
  if (!res) throw new Error("expected a response");
  assertEquals(res.status, 401);
});

test("/market-hours is read-only", () => {
  const result = handleAdminRoute(
    new Request("http://localhost/market-hours", { method: "PUT", body: "{}" }),
    "/market-hours",
    makeContext("admin")
  );
  assertEquals(result, null);
});

test("/admin/market-hours PUT stamps the admin's id over any client-supplied updatedBy", async () => {
  let forwarded: unknown;
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    forwarded = JSON.parse(String(init?.body));
    return Promise.resolve(new Response(JSON.stringify({ assetClasses: {} }), { status: 200 }));
  }) as typeof fetch;
  try {
    const res = await handleAdminRoute(
      new Request("http://localhost/admin/market-hours", {
        method: "PUT",
        body: JSON.stringify({ allowOutOfHours: false, updatedBy: "someone-else" }),
      }),
      "/admin/market-hours",
      makeContext("admin")
    );
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 200);
    assertEquals(forwarded, { allowOutOfHours: false, updatedBy: "u-1" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("/admin/market-hours PUT rejects a non-object body without calling market-sim", async () => {
  let called = false;
  globalThis.fetch = (() => {
    called = true;
    return Promise.resolve(new Response("{}"));
  }) as typeof fetch;
  try {
    const res = await handleAdminRoute(
      new Request("http://localhost/admin/market-hours", { method: "PUT", body: "not json" }),
      "/admin/market-hours",
      makeContext("admin")
    );
    if (!res) throw new Error("expected a response");
    assertEquals(res.status, 400);
    assertEquals(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
