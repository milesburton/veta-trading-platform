/**
 * Phase 2 of ADR 0018: in-memory resting book with tick-driven fill model.
 *
 * Each asset has one RestingBook. On every market tick the EMS calls
 * `advanceTick` with the mid price and traded volume; the model fills
 * resting orders whose limit price has been traded through, proportional
 * to tick volume / TICKS_PER_CYCLE. Orders past their `expiresAt` are
 * expired and returned as `ExpiredEntry` records.
 *
 * Fill probability uses a fixed reference spread (not the venue book's
 * random redraw) so an order does not fill just because the synthetic
 * book was redrawn. The random number generator is mulberry32 seeded per
 * book so fills are reproducible in tests given a known seed.
 */

export interface RestingEntry {
  childId: string;
  asset: string;
  side: "BUY" | "SELL";
  limitPrice: number;
  quantity: number;
  filledQty: number;
  expiresAt: number; // absolute ms; EMS enforces on its own clock
  addedAt: number;
}

export interface FillResult {
  childId: string;
  filledQty: number;
  totalFilledQty: number;
  done: boolean; // true when fully filled
}

export interface ExpiredEntry {
  childId: string;
  filledQty: number;
}

export interface TickResult {
  fills: FillResult[];
  expired: ExpiredEntry[];
}

/** Ticks per 4-minute cycle; divides daily tick volume per tick. */
export const TICKS_PER_CYCLE = 240;

/**
 * Half-spread in bps used to decide whether a resting order is
 * tradeable on a given tick. A BUY at limitPrice ≥ mid − halfSpreadBps
 * is considered reachable; a SELL at limitPrice ≤ mid + halfSpreadBps.
 */
export const DEFAULT_HALF_SPREAD_BPS = 5;

/** mulberry32: fast 32-bit PRNG seeded per book. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

export interface RestingBook {
  asset: string;
  entries: RestingEntry[];
  /** Call to get the next pseudo-random number in [0, 1). */
  rng: () => number;
  halfSpreadBps: number;
}

export function createRestingBook(
  asset: string,
  seed: number,
  halfSpreadBps = DEFAULT_HALF_SPREAD_BPS
): RestingBook {
  return { asset, entries: [], rng: mulberry32(seed), halfSpreadBps };
}

export function addEntry(book: RestingBook, entry: RestingEntry): RestingBook {
  return { ...book, entries: [...book.entries, entry] };
}

export function removeEntry(book: RestingBook, childId: string): RestingBook {
  return { ...book, entries: book.entries.filter((e) => e.childId !== childId) };
}

/**
 * Advance the book by one market tick.
 *
 * @param book       Current book state.
 * @param midPrice   Mid price for the asset on this tick.
 * @param tickVolume Traded volume for the asset on this tick.
 * @param now        Current time in ms (used for expiry check).
 * @returns          Updated book and any fills/expirations this tick.
 */
export function advanceTick(
  book: RestingBook,
  midPrice: number,
  tickVolume: number,
  now: number
): { book: RestingBook; result: TickResult } {
  const fills: FillResult[] = [];
  const expired: ExpiredEntry[] = [];
  const halfSpreadFactor = book.halfSpreadBps / 10_000;

  // Volume available to fill resting orders this tick (fair share of cycle volume).
  const availableVol = tickVolume / TICKS_PER_CYCLE;

  let remaining = availableVol;
  const nextEntries: RestingEntry[] = [];

  for (const entry of book.entries) {
    if (now >= entry.expiresAt) {
      expired.push({ childId: entry.childId, filledQty: entry.filledQty });
      continue;
    }

    const tradeable =
      entry.side === "BUY"
        ? entry.limitPrice >= midPrice * (1 - halfSpreadFactor)
        : entry.limitPrice <= midPrice * (1 + halfSpreadFactor);

    if (!tradeable || remaining <= 0) {
      nextEntries.push(entry);
      continue;
    }

    const unfilled = entry.quantity - entry.filledQty;
    // Randomly allocate a portion of remaining volume to this order (queue position proxy).
    const allocated = Math.min(unfilled, remaining * (0.5 + book.rng() * 0.5));
    const fillQty = Math.floor(allocated);

    if (fillQty <= 0) {
      nextEntries.push(entry);
      continue;
    }

    remaining -= fillQty;
    const newFilledQty = entry.filledQty + fillQty;
    const done = newFilledQty >= entry.quantity;

    fills.push({
      childId: entry.childId,
      filledQty: fillQty,
      totalFilledQty: newFilledQty,
      done,
    });

    if (!done) {
      nextEntries.push({ ...entry, filledQty: newFilledQty });
    }
    // done orders are dropped from the book
  }

  return {
    book: { ...book, entries: nextEntries },
    result: { fills, expired },
  };
}

/** Expire all entries past `now`, regardless of fill state. */
export function expireAll(
  book: RestingBook,
  now: number
): { book: RestingBook; expired: ExpiredEntry[] } {
  const expired: ExpiredEntry[] = [];
  const remaining: RestingEntry[] = [];
  for (const entry of book.entries) {
    if (now >= entry.expiresAt) {
      expired.push({ childId: entry.childId, filledQty: entry.filledQty });
    } else {
      remaining.push(entry);
    }
  }
  return { book: { ...book, entries: remaining }, expired };
}

/** Total open quantity across all resting entries for a given parent. */
export function openQtyForParent(book: RestingBook, parentOrderId: string): number {
  return book.entries
    .filter((e) => e.childId.startsWith(parentOrderId))
    .reduce((sum, e) => sum + (e.quantity - e.filledQty), 0);
}
