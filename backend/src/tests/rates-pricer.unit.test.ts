import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { createAnalyticsPricer, PricingError } from "../rfq/rates-pricer.ts";

const SWAP = {
  startYears: 0,
  tenorYears: 5,
  fixedRate: 0.04,
  direction: "pay-fixed" as const,
  notional: 1,
  fixedFrequency: 1,
};

test("posts each product to its analytics route", async () => {
  const seen: string[] = [];
  const pricer = createAnalyticsPricer("http://analytics", async (url, body) => {
    seen.push(`${url} ${JSON.parse(body).tenorYears}`);
    return new Response(JSON.stringify({ parRate: 0.04 }), { status: 200 });
  });
  assertEquals((await pricer.swap(SWAP)).parRate, 0.04);
  await pricer.option({ instrument: "cap", tenorYears: 2, strike: 0.04, vol: 0.2 });
  await pricer.strategy({
    family: "bond",
    strategy: "straddle",
    tenorYears: 3,
    strike: 99,
    vol: 0.05,
  });
  assertEquals(seen, [
    "http://analytics/swap 5",
    "http://analytics/rate-option 2",
    "http://analytics/rate-option-strategy 3",
  ]);
});

test("retries a refused connection, then gives up as unreachable", async () => {
  let calls = 0;
  const flaky = createAnalyticsPricer(
    "http://a",
    async () => {
      calls++;
      if (calls < 3) throw new TypeError("fetch failed");
      return new Response("{}", { status: 200 });
    },
    [0, 0]
  );
  await flaky.swap(SWAP);
  assertEquals(calls, 3);

  const dead = createAnalyticsPricer("http://a", () => Promise.reject(new TypeError("nope")), [0]);
  const err = await dead.swap(SWAP).catch((e: PricingError) => e);
  assertEquals([(err as PricingError).status, err instanceof PricingError], [503, true]);
});

test("HTTP errors carry the analytics message and status", async () => {
  const pricer = createAnalyticsPricer("http://a", async (url) =>
    url.endsWith("/swap")
      ? new Response(JSON.stringify({ error: "notional must be positive" }), { status: 400 })
      : new Response("oops", { status: 500 })
  );
  const bad = (await pricer.swap(SWAP).catch((e) => e)) as PricingError;
  assertEquals([bad.message, bad.status], ["notional must be positive", 400]);
  const broken = (await pricer
    .option({ instrument: "cap", tenorYears: 2, strike: 0.04, vol: 0.2 })
    .catch((e) => e)) as PricingError;
  assertEquals([broken.message, broken.status], ["analytics returned 500", 500]);
});
