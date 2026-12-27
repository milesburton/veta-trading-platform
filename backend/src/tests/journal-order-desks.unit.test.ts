import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { createDeskResolver } from "../journal/order-desks.ts";

function lookupFrom(desks: Record<string, string>) {
  const calls: string[] = [];
  const lookup = async (orderId: string) => {
    calls.push(orderId);
    return desks[orderId] ?? null;
  };
  return { lookup, calls };
}

test("[order-desks] an event's own desk wins and is remembered for its children", async () => {
  const { lookup, calls } = lookupFrom({});
  const resolver = createDeskResolver(lookup);
  assertEquals(await resolver.resolve("o-1", "fi"), "fi");
  assertEquals(await resolver.resolve("o-1", null), "fi");
  assertEquals(calls, []);
});

test("[order-desks] an unknown order is looked up once, then remembered", async () => {
  const { lookup, calls } = lookupFrom({ "o-2": "commodities" });
  const resolver = createDeskResolver(lookup);
  assertEquals(await resolver.resolve("o-2", null), "commodities");
  assertEquals(await resolver.resolve("o-2", null), "commodities");
  assertEquals(calls, ["o-2"]);
});

test("[order-desks] no order id, no desk and a failed lookup all give null", async () => {
  const resolver = createDeskResolver(async () => {
    throw new Error("db down");
  });
  assertEquals(await resolver.resolve(null, null), null);
  assertEquals(await resolver.resolve(null, "fx"), "fx");
  assertEquals(await resolver.resolve("o-3", null), null);
});

test("[order-desks] the oldest order is forgotten past the limit", async () => {
  const { lookup, calls } = lookupFrom({});
  const resolver = createDeskResolver(lookup, 2);
  await resolver.resolve("a", "fi");
  await resolver.resolve("b", "fx");
  await resolver.resolve("c", "equity");
  assertEquals(await resolver.resolve("b", null), "fx");
  assertEquals(await resolver.resolve("a", null), null);
  assertEquals(calls, ["a"]);
});
