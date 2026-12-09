import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { Position } from "./checks.ts";
import {
  fromSnapshot,
  type PositionBook,
  rollToNewDay,
  SnapshotSchema,
  toSnapshot,
} from "./position-snapshot.ts";

function pos(symbol: string, netQty: number, avgPrice: number, realisedPnl = 0): Position {
  return { symbol, netQty, avgPrice, costBasis: netQty * avgPrice, realisedPnl, fillCount: 1 };
}

function book(): PositionBook {
  return new Map([
    [
      "u1",
      new Map([
        ["AAPL", pos("AAPL", 100, 200, -500)],
        ["MSFT", pos("MSFT", 0, 0, 250)],
      ]),
    ],
    ["u2", new Map([["TSLA", pos("TSLA", 0, 0, 0)]])],
  ]);
}

test("[risk/positions] a snapshot round-trips open positions and today's P&L", () => {
  const snapshot = toSnapshot("2026-12-09", book());
  assertEquals(SnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot))), snapshot);
  assertEquals(Object.keys(snapshot.positions), ["u1"]);
  const restored = fromSnapshot(snapshot);
  assertEquals(restored.get("u1")?.get("AAPL"), pos("AAPL", 100, 200, -500));
  assertEquals(restored.get("u1")?.get("MSFT")?.realisedPnl, 250);
  assertEquals(restored.has("u2"), false);
});

test("[risk/positions] a new day resets P&L and re-bases open positions to the mark", () => {
  const b = book();
  rollToNewDay(b, (symbol) => (symbol === "AAPL" ? 210 : undefined));
  assertEquals(b.get("u1")?.get("AAPL"), {
    ...pos("AAPL", 100, 210, 0),
    fillCount: 1,
  });
  assertEquals(b.get("u1")?.has("MSFT"), false);
  assertEquals(b.has("u2"), false);
});

test("[risk/positions] a new day keeps the old price when there is no mark", () => {
  const b: PositionBook = new Map([["u1", new Map([["GS", pos("GS", -50, 400, 90)]])]]);
  rollToNewDay(b, () => undefined);
  assertEquals(b.get("u1")?.get("GS"), pos("GS", -50, 400, 0));
});
