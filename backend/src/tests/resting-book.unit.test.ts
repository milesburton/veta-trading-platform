/**
 * Tests for the phase-2 resting book fill model (ADR 0018).
 *
 * Each test names the invariant it protects and why it matters.
 * The book uses mulberry32 seeded at 1 for all tests so fills are
 * deterministic and assertions don't drift between runs.
 */
import { test } from "#veta/test";
import { assertEquals, assertNotEquals } from "#veta/test-assert";
import {
  addEntry,
  advanceTick,
  createRestingBook,
  expireAll,
  openQtyForParent,
  removeEntry,
  TICKS_PER_CYCLE,
  type RestingEntry,
} from "../ems/resting-book.ts";

const NOW = 1_000_000;
const FAR_FUTURE = NOW + 60_000;

function entry(overrides: Partial<RestingEntry> = {}): RestingEntry {
  return {
    childId: "P1-child-1",
    asset: "AAPL",
    side: "BUY",
    limitPrice: 100,
    quantity: 100,
    filledQty: 0,
    expiresAt: FAR_FUTURE,
    addedAt: NOW,
    ...overrides,
  };
}

function book(halfSpreadBps = 5) {
  return createRestingBook("AAPL", 1, halfSpreadBps);
}

// --- createRestingBook ---

test("[resting-book] new book has no entries", () => {
  // An empty book must not fill or expire anything on the first tick.
  const b = book();
  assertEquals(b.entries.length, 0);
});

// --- addEntry / removeEntry ---

test("[resting-book] addEntry inserts the entry", () => {
  // Entries must survive a round-trip through add so the book retains them.
  const b = addEntry(book(), entry());
  assertEquals(b.entries.length, 1);
  assertEquals(b.entries[0].childId, "P1-child-1");
});

test("[resting-book] addEntry does not mutate the original book", () => {
  // Immutable update pattern keeps concurrent tick processing safe.
  const original = book();
  addEntry(original, entry());
  assertEquals(original.entries.length, 0);
});

test("[resting-book] removeEntry removes by childId", () => {
  // Cancel must remove exactly the target order and nothing else.
  let b = book();
  b = addEntry(b, entry({ childId: "P1-child-1" }));
  b = addEntry(b, entry({ childId: "P1-child-2" }));
  b = removeEntry(b, "P1-child-1");
  assertEquals(b.entries.length, 1);
  assertEquals(b.entries[0].childId, "P1-child-2");
});

test("[resting-book] removeEntry on unknown id leaves book unchanged", () => {
  // Idempotent cancel prevents errors on double-cancel or stale messages.
  let b = addEntry(book(), entry({ childId: "P1-child-1" }));
  b = removeEntry(b, "NONEXISTENT");
  assertEquals(b.entries.length, 1);
});

// --- advanceTick: expiry ---

test("[resting-book] advanceTick expires orders past expiresAt", () => {
  // EMS enforces expiry on its own clock; expired orders must not fill.
  const b = addEntry(book(), entry({ expiresAt: NOW - 1 }));
  const { result } = advanceTick(b, 100, 10_000, NOW);
  assertEquals(result.expired.length, 1);
  assertEquals(result.expired[0].childId, "P1-child-1");
  assertEquals(result.fills.length, 0);
});

test("[resting-book] advanceTick removes expired orders from book", () => {
  // Expired orders must leave the book so they don't consume fill capacity later.
  const b = addEntry(book(), entry({ expiresAt: NOW - 1 }));
  const { book: next } = advanceTick(b, 100, 10_000, NOW);
  assertEquals(next.entries.length, 0);
});

test("[resting-book] advanceTick keeps non-expired orders in book", () => {
  // Orders with future expiresAt must remain or fill; they must not be expired.
  const b = addEntry(book(), entry({ expiresAt: NOW + 1_000 }));
  const { result } = advanceTick(b, 100, 10_000, NOW);
  assertEquals(result.expired.length, 0);
});

// --- advanceTick: fill logic ---

test("[resting-book] BUY below spread does not fill", () => {
  // A BUY limit well below mid − halfSpread is not reachable this tick.
  const b = addEntry(book(10), entry({ side: "BUY", limitPrice: 90, quantity: 100 }));
  // mid = 100, halfSpread = 10bps => threshold = 100 * (1 - 0.001) = 99.9
  // limitPrice 90 < 99.9 => not tradeable
  const { result } = advanceTick(b, 100, 100_000, NOW);
  assertEquals(result.fills.length, 0);
});

test("[resting-book] SELL above spread does not fill", () => {
  // A SELL limit well above mid + halfSpread is not reachable this tick.
  const b = addEntry(book(10), entry({ side: "SELL", limitPrice: 110, quantity: 100 }));
  // mid = 100, halfSpread = 10bps => threshold = 100 * (1 + 0.001) = 100.1
  // limitPrice 110 > 100.1 => not tradeable
  const { result } = advanceTick(b, 100, 100_000, NOW);
  assertEquals(result.fills.length, 0);
});

test("[resting-book] BUY at mid fills when in spread", () => {
  // A BUY at mid is inside the spread and must receive some fill.
  const b = addEntry(book(50), entry({ side: "BUY", limitPrice: 100, quantity: 1_000 }));
  // halfSpread = 50bps => threshold = 99.95; 100 ≥ 99.95 => tradeable
  const { result } = advanceTick(b, 100, 240_000, NOW);
  assertEquals(result.fills.length > 0, true);
  assertEquals(result.fills[0].filledQty > 0, true);
});

test("[resting-book] SELL at mid fills when in spread", () => {
  // Symmetric to BUY — SELL at mid must also fill.
  const b = addEntry(book(50), entry({ side: "SELL", limitPrice: 100, quantity: 1_000 }));
  const { result } = advanceTick(b, 100, 240_000, NOW);
  assertEquals(result.fills.length > 0, true);
});

test("[resting-book] filled qty never exceeds order quantity", () => {
  // Over-fill would cause the algo to send too little on subsequent slices.
  let b = addEntry(book(100), entry({ side: "BUY", limitPrice: 100, quantity: 10 }));
  // Run many ticks to accumulate fills.
  for (let i = 0; i < 50; i++) {
    const { book: next, result } = advanceTick(b, 100, 1_000_000, NOW + i * 1000);
    b = next;
    for (const f of result.fills) {
      assertEquals(f.totalFilledQty <= 10, true);
    }
  }
});

test("[resting-book] fully filled order is marked done and removed from book", () => {
  // Once fully filled the entry must leave the book to avoid re-filling.
  let b = addEntry(book(100), entry({ side: "BUY", limitPrice: 100, quantity: 1 }));
  let doneFound = false;
  for (let i = 0; i < 20; i++) {
    const { book: next, result } = advanceTick(b, 100, 1_000_000, NOW + i * 1000);
    b = next;
    if (result.fills.some((f) => f.done)) {
      doneFound = true;
      assertEquals(
        b.entries.find((e) => e.childId === "P1-child-1"),
        undefined
      );
      break;
    }
  }
  assertEquals(doneFound, true);
});

test("[resting-book] fill qty per tick bounded by tickVolume / TICKS_PER_CYCLE", () => {
  // Per-tick fill must not exceed the fair-share of cycle volume.
  const tickVolume = 1_000;
  const maxFillPerTick = tickVolume / TICKS_PER_CYCLE;
  const b = addEntry(book(100), entry({ side: "BUY", limitPrice: 100, quantity: 100_000 }));
  const { result } = advanceTick(b, 100, tickVolume, NOW);
  for (const f of result.fills) {
    assertEquals(f.filledQty <= maxFillPerTick, true);
  }
});

test("[resting-book] zero tick volume produces no fills", () => {
  // No traded volume => no fills; prevents fills on stale market data.
  const b = addEntry(book(100), entry({ side: "BUY", limitPrice: 100, quantity: 100 }));
  const { result } = advanceTick(b, 100, 0, NOW);
  assertEquals(result.fills.length, 0);
});

// --- advanceTick: multiple entries ---

test("[resting-book] multiple entries share tick volume", () => {
  // Volume must not be double-counted across entries in the same tick.
  let b = book(100);
  b = addEntry(b, entry({ childId: "P1-child-1", limitPrice: 100, quantity: 10_000 }));
  b = addEntry(b, entry({ childId: "P1-child-2", limitPrice: 100, quantity: 10_000 }));
  const tickVolume = TICKS_PER_CYCLE; // 1 share unit available
  const { result } = advanceTick(b, 100, tickVolume, NOW);
  const totalFill = result.fills.reduce((s, f) => s + f.filledQty, 0);
  assertEquals(totalFill <= 1, true); // floored to integer
});

// --- expireAll ---

test("[resting-book] expireAll removes all entries past now", () => {
  // Used on EMS restart to clear the entire book.
  let b = book();
  b = addEntry(b, entry({ childId: "C1", expiresAt: NOW - 1 }));
  b = addEntry(b, entry({ childId: "C2", expiresAt: NOW + 1_000 }));
  const { book: next, expired } = expireAll(b, NOW);
  assertEquals(expired.length, 1);
  assertEquals(expired[0].childId, "C1");
  assertEquals(next.entries.length, 1);
  assertEquals(next.entries[0].childId, "C2");
});

test("[resting-book] expireAll on empty book returns empty arrays", () => {
  // No entries => no-op; must not throw.
  const { expired } = expireAll(book(), NOW);
  assertEquals(expired.length, 0);
});

// --- openQtyForParent ---

test("[resting-book] openQtyForParent sums unfilled quantity for parent's children", () => {
  // Risk engine uses open quantity to check against the open-order limit.
  let b = book();
  b = addEntry(b, entry({ childId: "P1-child-1", quantity: 50, filledQty: 20 }));
  b = addEntry(b, entry({ childId: "P1-child-2", quantity: 30, filledQty: 0 }));
  b = addEntry(b, entry({ childId: "P2-child-1", quantity: 100, filledQty: 0 }));
  const open = openQtyForParent(b, "P1");
  assertEquals(open, 60); // (50-20) + (30-0)
});

test("[resting-book] openQtyForParent returns 0 for unknown parent", () => {
  // No children => zero open qty; avoids undefined/NaN in risk checks.
  const b = addEntry(book(), entry({ childId: "P1-child-1" }));
  assertEquals(openQtyForParent(b, "UNKNOWN"), 0);
});

// --- RNG determinism ---

test("[resting-book] same seed produces same fill sequence", () => {
  // Deterministic fills make CI stable and test assertions reliable.
  function runFills(seed: number): number[] {
    let b = addEntry(
      createRestingBook("AAPL", seed, 100),
      entry({ side: "BUY", limitPrice: 100, quantity: 10_000 })
    );
    const fills: number[] = [];
    for (let i = 0; i < 5; i++) {
      const { book: next, result } = advanceTick(b, 100, 24_000, NOW + i * 1000);
      b = next;
      fills.push(result.fills.reduce((s, f) => s + f.filledQty, 0));
    }
    return fills;
  }
  assertEquals(runFills(42), runFills(42));
});

test("[resting-book] different seeds produce different fill sequences", () => {
  // Per-asset seeds prevent correlated fills across books.
  function runFills(seed: number): number[] {
    let b = addEntry(
      createRestingBook("AAPL", seed, 100),
      entry({ side: "BUY", limitPrice: 100, quantity: 10_000 })
    );
    const fills: number[] = [];
    for (let i = 0; i < 10; i++) {
      const { book: next, result } = advanceTick(b, 100, 24_000, NOW + i * 1000);
      b = next;
      fills.push(result.fills.reduce((s, f) => s + f.filledQty, 0));
    }
    return fills;
  }
  assertNotEquals(runFills(1), runFills(2));
});
