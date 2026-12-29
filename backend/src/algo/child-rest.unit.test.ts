import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { childRest, restingAlgos } from "./child-rest.ts";

const NOW = 1_000_000;
const request = { limitPrice: 100, now: NOW, parentExpiresAt: NOW + 60_000, windowMs: 5_000 };

test("[child-rest] reads the opted-in algos from a comma list", () => {
  assertEquals([...restingAlgos(" limit, TWAP ,,pov")], ["LIMIT", "TWAP", "POV"]);
  assertEquals(restingAlgos(undefined).size, 0);
  assertEquals(restingAlgos("").size, 0);
});

test("[child-rest] an opted-in algo's child rests for its window", () => {
  const rest = childRest("TWAP", request, new Set(["TWAP"]));
  assertEquals(rest, { child: { expiresAt: NOW + 5_000 }, inFlight: { restsUntil: NOW + 5_000 } });
});

test("[child-rest] a child never rests beyond its parent's expiry", () => {
  const rest = childRest("LIMIT", { ...request, windowMs: Infinity }, new Set(["LIMIT"]));
  assertEquals(rest.child.expiresAt, NOW + 60_000);
  assertEquals(rest.inFlight.restsUntil, NOW + 60_000);
});

test("[child-rest] algos that have not opted in stay immediate-or-cancel", () => {
  assertEquals(childRest("POV", request, new Set(["TWAP"])), { child: {}, inFlight: {} });
  assertEquals(childRest("POV", request, new Set()), { child: {}, inFlight: {} });
});

test("[child-rest] a child without a limit price never rests", () => {
  const rest = childRest("TWAP", { ...request, limitPrice: undefined }, new Set(["TWAP"]));
  assertEquals(rest, { child: {}, inFlight: {} });
});

test("[child-rest] a parent that has already expired gives no rest", () => {
  const rest = childRest("TWAP", { ...request, parentExpiresAt: NOW }, new Set(["TWAP"]));
  assertEquals(rest, { child: {}, inFlight: {} });
});
