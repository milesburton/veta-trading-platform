import { afterEach, vi } from "vitest";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { GatewayContext, ServiceUrls } from "../gateway/context.ts";
import { handleRatesRoute } from "../gateway/routes/rates.ts";

interface Upstream {
  url: string;
  method: string;
  body: string | null;
}

function stubUpstream(): Upstream[] {
  const calls: Upstream[] = [];
  vi.stubGlobal("fetch", (input: Request | URL | string, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : null,
    });
    return Promise.resolve(new Response("{}", { status: 200 }));
  });
  return calls;
}

function context(role: string | null): GatewayContext {
  return {
    urls: { rfqService: "http://rfq" } as ServiceUrls,
    requireAuth: () =>
      Promise.resolve(
        role === null
          ? new Response("{}", { status: 401 })
          : {
              user: { id: "u-7", name: "Test", role, avatar_emoji: "x" },
              limits: { max_order_qty: 1, max_daily_notional: 1, allowed_strategies: [] },
            }
      ),
  } as unknown as GatewayContext;
}

const request = (method: string, path: string, body?: string): Request =>
  new Request(`http://gw${path}`, { method, ...(body === undefined ? {} : { body }) });

afterEach(() => {
  vi.unstubAllGlobals();
});

test("booking stamps the caller as trader, whatever the body says", async () => {
  const calls = stubUpstream();
  const res = await handleRatesRoute(
    request("POST", "/rates/trades", JSON.stringify({ product: {}, traderId: "someone-else" })),
    "/rates/trades",
    context("trader")
  );
  assertEquals(res?.status, 200);
  assertEquals(calls[0].url, "http://rfq/rates/trades");
  assertEquals(JSON.parse(calls[0].body ?? "{}").traderId, "u-7");
});

test("a body that is not JSON is passed on for the service to reject", async () => {
  const calls = stubUpstream();
  await handleRatesRoute(
    request("POST", "/rates/trades", "nope"),
    "/rates/trades",
    context("admin")
  );
  assertEquals(calls[0].body, "nope");
});

test("external clients cannot see the book; viewers cannot book", async () => {
  stubUpstream();
  const hidden = await handleRatesRoute(
    request("GET", "/rates/positions"),
    "/rates/positions",
    context("external-client")
  );
  assertEquals(hidden?.status, 403);
  const booking = await handleRatesRoute(
    request("POST", "/rates/trades", "{}"),
    "/rates/trades",
    context("viewer")
  );
  assertEquals(booking?.status, 403);
});

test("reads and cancels go to the rfq service with their query", async () => {
  const calls = stubUpstream();
  await handleRatesRoute(
    request("GET", "/rates/trades?book=RATES-VOL"),
    "/rates/trades",
    context("viewer")
  );
  await handleRatesRoute(
    request("PUT", "/rates/trades/RT1/cancel", "{}"),
    "/rates/trades/RT1/cancel",
    context("sales")
  );
  assertEquals(calls[0].url, "http://rfq/rates/trades?book=RATES-VOL");
  assertEquals([calls[1].url, calls[1].method], ["http://rfq/rates/trades/RT1/cancel", "PUT"]);
});

test("unknown paths fall through and unauthenticated calls stop", async () => {
  assertEquals(
    await handleRatesRoute(request("GET", "/rates/other"), "/rates/other", context("admin")),
    null
  );
  const res = await handleRatesRoute(
    request("GET", "/rates/trades"),
    "/rates/trades",
    context(null)
  );
  assertEquals(res?.status, 401);
});

test("RFQ calls carry the caller as actor, in the body and in the query", async () => {
  const calls = stubUpstream();
  await handleRatesRoute(
    request("POST", "/rates/rfq", JSON.stringify({ actorId: "x", actorRole: "admin" })),
    "/rates/rfq",
    context("external-client")
  );
  await handleRatesRoute(
    request("GET", "/rates/rfq?actorId=x&actorRole=admin"),
    "/rates/rfq",
    context("external-client")
  );
  const body = JSON.parse(calls[0].body ?? "{}");
  assertEquals([body.actorId, body.actorRole], ["u-7", "external-client"]);
  assertEquals(calls[1].url, "http://rfq/rates/rfq?actorId=u-7&actorRole=external-client");
});

test("clients may ask and trade but not quote as the desk", async () => {
  stubUpstream();
  const call = (path: string, role: string) =>
    handleRatesRoute(request("POST", path, "{}"), path, context(role));
  assertEquals((await call("/rates/rfq/RR1/execute", "external-client"))?.status, 200);
  assertEquals((await call("/rates/rfq/RR1/desk-quote", "external-client"))?.status, 403);
  assertEquals((await call("/rates/rfq/RR1/desk-quote", "trader"))?.status, 200);
  assertEquals((await call("/rates/rfq", "viewer"))?.status, 403);
});
