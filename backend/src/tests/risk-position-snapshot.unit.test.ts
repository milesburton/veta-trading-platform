import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import type { Position } from "../risk-engine/checks.ts";
import type { PositionBook } from "../risk-engine/position-snapshot.ts";
import { fromSnapshot, rollToNewDay, toSnapshot } from "../risk-engine/position-snapshot.ts";

function pos(overrides: Partial<Position> = {}): Position {
  return {
    symbol: "AAPL",
    netQty: 100,
    avgPrice: 150,
    costBasis: 15_000,
    realisedPnl: 0,
    fillCount: 1,
    ...overrides,
  };
}

function book(entries: [string, [string, Position][]][]): PositionBook {
  return new Map(entries.map(([userId, syms]) => [userId, new Map(syms)]));
}

test("[position-snapshot] toSnapshot serialises open positions only", () => {
  const b = book([
    [
      "u1",
      [
        ["AAPL", pos()],
        ["MSFT", pos({ netQty: 0, realisedPnl: 0 })],
      ],
    ],
  ]);
  const snap = toSnapshot("2026-12-12", b);
  assertEquals(snap.dayKey, "2026-12-12");
  assertEquals(snap.positions.u1.length, 1);
  assertEquals(snap.positions.u1[0].symbol, "AAPL");
});

test("[position-snapshot] toSnapshot includes flat position with nonzero realisedPnl", () => {
  const b = book([["u1", [["AAPL", pos({ netQty: 0, realisedPnl: 500 })]]]]);
  const snap = toSnapshot("2026-12-12", b);
  assertEquals(snap.positions.u1.length, 1);
});

test("[position-snapshot] toSnapshot omits users with no open positions", () => {
  const b = book([["u1", [["AAPL", pos({ netQty: 0, realisedPnl: 0 })]]]]);
  const snap = toSnapshot("2026-12-12", b);
  assertEquals(Object.keys(snap.positions).length, 0);
});

test("[position-snapshot] fromSnapshot round-trips a book", () => {
  const b = book([["u1", [["AAPL", pos()]]]]);
  const snap = toSnapshot("2026-12-12", b);
  const restored = fromSnapshot(snap);
  assertEquals(restored.get("u1")?.get("AAPL")?.netQty, 100);
  assertEquals(restored.get("u1")?.get("AAPL")?.avgPrice, 150);
});

test("[position-snapshot] fromSnapshot returns independent copies", () => {
  const b = book([["u1", [["AAPL", pos()]]]]);
  const snap = toSnapshot("d", b);
  const restored = fromSnapshot(snap);
  const aapl = restored.get("u1")?.get("AAPL");
  if (aapl) aapl.netQty = 999;
  const restored2 = fromSnapshot(snap);
  assertEquals(restored2.get("u1")?.get("AAPL")?.netQty, 100);
});

test("[position-snapshot] rollToNewDay resets realisedPnl and rebases to mark price", () => {
  const b = book([["u1", [["AAPL", pos({ realisedPnl: 200, avgPrice: 150 })]]]]);
  rollToNewDay(b, (sym) => (sym === "AAPL" ? 160 : undefined));
  const p = b.get("u1")?.get("AAPL");
  assertEquals(p?.realisedPnl, 0);
  assertEquals(p?.avgPrice, 160);
  assertEquals(p?.costBasis, 100 * 160);
});

test("[position-snapshot] rollToNewDay keeps avgPrice when mark unavailable", () => {
  const b = book([["u1", [["AAPL", pos({ avgPrice: 150 })]]]]);
  rollToNewDay(b, () => undefined);
  assertEquals(b.get("u1")?.get("AAPL")?.avgPrice, 150);
});

test("[position-snapshot] rollToNewDay drops flat positions", () => {
  const b = book([["u1", [["AAPL", pos({ netQty: 0, realisedPnl: 0 })]]]]);
  rollToNewDay(b, () => 200);
  assertEquals(b.get("u1"), undefined);
});

test("[position-snapshot] rollToNewDay drops user map when all positions flat", () => {
  const b = book([
    [
      "u1",
      [
        ["AAPL", pos({ netQty: 0, realisedPnl: 0 })],
        ["MSFT", pos({ symbol: "MSFT", netQty: 0, realisedPnl: 0 })],
      ],
    ],
  ]);
  rollToNewDay(b, () => 200);
  assertEquals(b.has("u1"), false);
});

test("[position-snapshot] rollToNewDay keeps positions with nonzero netQty across multiple users", () => {
  const b = book([
    ["u1", [["AAPL", pos({ netQty: 50 })]]],
    ["u2", [["MSFT", pos({ symbol: "MSFT", netQty: 0, realisedPnl: 0 })]]],
  ]);
  rollToNewDay(b, () => 100);
  assertEquals(b.has("u1"), true);
  assertEquals(b.has("u2"), false);
});
