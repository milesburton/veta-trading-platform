import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { priceDecimals, roundHalfEven } from "./rounding.ts";

test("exact halves round to the even digit", () => {
  const cases: [number, number, number][] = [
    [1.08645, 4, 1.0864],
    [1.08655, 4, 1.0866],
    [1.005, 2, 1],
    [1.015, 2, 1.02],
    [2.5, 0, 2],
    [3.5, 0, 4],
    [-2.5, 0, -2],
    [-3.5, 0, -4],
  ];
  for (const [value, decimals, expected] of cases) {
    assertEquals(roundHalfEven(value, decimals), expected, `${value} to ${decimals}`);
  }
});

test("other values round to the nearest", () => {
  assertEquals(roundHalfEven(1.08644, 4), 1.0864);
  assertEquals(roundHalfEven(1.08646, 4), 1.0865);
  assertEquals(roundHalfEven(350.888, 2), 350.89);
});

test("currency pairs use four decimals and everything else two", () => {
  assertEquals([priceDecimals("EUR/USD"), priceDecimals("AAPL")], [4, 2]);
});
