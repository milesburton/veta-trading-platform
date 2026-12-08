import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { asksForBothSides, withoutTimeInForce, withStatedTerms } from "./parse-ticket-rules.ts";

const order = { side: "BUY", symbol: "AAPL", quantity: 500 };

test("withStatedTerms takes the time in force from the text, not the model", () => {
  const guessed = { ...order, tif: "IOC" };
  for (const [input, tif] of [
    ["buy 500 apple good till cancelled", "GTC"],
    ["buy 500 apple good until canceled", "GTC"],
    ["buy 500 apple, immediate or cancel", "IOC"],
    ["buy 500 apple fill-or-kill", "FOK"],
    ["buy 500 apple for the day", "DAY"],
  ]) {
    assertEquals(withStatedTerms(guessed, input), { ...order, tif });
  }
  assertEquals(withStatedTerms(guessed, "buy 500 apple"), order);
});

test("withStatedTerms drops a quantity the text never gave", () => {
  assertEquals(withStatedTerms(order, "buy some apple"), { side: "BUY", symbol: "AAPL" });
  assertEquals(withStatedTerms(order, "buy five hundred apple"), order);
});

test("withStatedTerms leaves non-objects alone", () => {
  assertEquals(withStatedTerms(null, "buy"), null);
  assertEquals(withStatedTerms("x", "buy"), "x");
});

test("withoutTimeInForce hides the phrase from the model", () => {
  assertEquals(withoutTimeInForce("dump 300 tesla, immediate or cancel"), "dump 300 tesla");
  assertEquals(withoutTimeInForce("buy 5 amd gtc at 100"), "buy 5 amd  at 100");
  assertEquals(withoutTimeInForce("buy 5 amd"), "buy 5 amd");
});

test("asksForBothSides spots a buy and a sell in one instruction", () => {
  assertEquals(asksForBothSides("buy some apple and sell some tesla"), true);
  assertEquals(asksForBothSides("sell 2k microsoft"), false);
});
