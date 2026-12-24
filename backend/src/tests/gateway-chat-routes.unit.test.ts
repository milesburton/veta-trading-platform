import { afterEach, vi } from "vitest";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { GatewayContext, ServiceUrls } from "../gateway/context.ts";
import { handleChatRoute } from "../gateway/routes/chat.ts";

interface Upstream {
  url: string;
  body: string | null;
}

const DIRECTORY = [
  { id: "alice", name: "Alice Trader", role: "trader", firm: null },
  { id: "bob", name: "Bob Sales", role: "sales", firm: null },
];

function stubUpstream(directoryOk = true): Upstream[] {
  const calls: Upstream[] = [];
  vi.stubGlobal("fetch", (input: Request | URL | string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? init.body : null });
    if (url.endsWith("/directory")) {
      return Promise.resolve(
        new Response(JSON.stringify({ users: DIRECTORY }), { status: directoryOk ? 200 : 500 })
      );
    }
    if (url.includes("/export")) {
      return Promise.resolve(
        new Response("a,b\n", {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": 'attachment; filename="x.csv"',
          },
        })
      );
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  });
  return calls;
}

function context(role: string | null): GatewayContext {
  return {
    urls: { rfqService: "http://rfq", userService: "http://users" } as ServiceUrls,
    requireAuth: () =>
      Promise.resolve(
        role === null
          ? new Response("{}", { status: 401 })
          : {
              user: { id: "u-7", name: "Pat Client", role, avatar_emoji: "x" },
              limits: { max_order_qty: 1, max_daily_notional: 1, allowed_strategies: [] },
            }
      ),
  } as unknown as GatewayContext;
}

const request = (method: string, path: string, body?: unknown): Request =>
  new Request(`http://gw${path}`, {
    method,
    headers: { cookie: "veta_user=tok" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const call = (method: string, path: string, role: string | null, body?: unknown) =>
  handleChatRoute(request(method, path, body), path.split("?")[0], context(role));

afterEach(() => {
  vi.unstubAllGlobals();
});

test("messages and queries carry the caller as actor, whatever the client sent", async () => {
  const calls = stubUpstream();
  await call("POST", "/chat/conversations/DM-a--b/messages", "external-client", {
    body: "hi",
    actorId: "alice",
    actorRole: "admin",
  });
  await call("GET", "/chat/conversations?actorId=alice", "external-client");
  const body = JSON.parse(calls[0].body ?? "{}");
  assertEquals(
    [body.actorId, body.actorRole, body.actorName, body.body],
    ["u-7", "external-client", "Pat Client", "hi"]
  );
  assertEquals(
    calls[1].url,
    "http://rfq/chat/conversations?actorId=u-7&actorRole=external-client&actorName=Pat+Client"
  );
});

test("new conversations take their members from the caller's directory", async () => {
  const calls = stubUpstream();
  const res = await call("POST", "/chat/conversations", "external-client", {
    kind: "group",
    members: [{ id: "alice", name: "Fake", role: "admin" }, "bob"],
  });
  assertEquals(res?.status, 200);
  const sent = JSON.parse(
    calls.find((c) => c.url === "http://rfq/chat/conversations")?.body ?? "{}"
  );
  assertEquals(sent.members, DIRECTORY);
  const outside = await call("POST", "/chat/conversations", "external-client", {
    kind: "direct",
    members: ["client-2"],
  });
  assertEquals(outside?.status, 400);
});

test("an unreadable directory stops a new conversation", async () => {
  stubUpstream(false);
  const res = await call("POST", "/chat/conversations", "trader", {
    kind: "direct",
    members: ["alice"],
  });
  assertEquals(res?.status, 502);
  assertEquals((await call("GET", "/chat/directory", "trader"))?.status, 502);
});

test("the compliance record is for compliance and admin; the export keeps its file name", async () => {
  stubUpstream();
  assertEquals((await call("GET", "/chat/compliance/messages", "trader"))?.status, 403);
  assertEquals((await call("GET", "/chat/compliance/verify", "compliance"))?.status, 200);
  const csv = await call("GET", "/chat/compliance/export", "admin");
  assertEquals(csv?.headers.get("Content-Disposition"), 'attachment; filename="x.csv"');
  assertEquals(await csv?.text(), "a,b\n");
});

test("the directory, unknown paths and missing sessions", async () => {
  stubUpstream();
  const dir = await call("GET", "/chat/directory", "viewer");
  assert(dir);
  assertEquals((await dir.json()).users.length, 2);
  assertEquals(await call("GET", "/chat/other", "admin"), null);
  assertEquals((await call("GET", "/chat/conversations", null))?.status, 401);
  assertEquals((await call("POST", "/chat/rfq/RR1", "trader", "nope"))?.status, 400);
});
