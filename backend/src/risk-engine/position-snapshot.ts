import { z } from "zod";
import type { Position } from "./checks.ts";

export type PositionBook = Map<string, Map<string, Position>>;

const PositionSchema = z.object({
  symbol: z.string(),
  netQty: z.number(),
  avgPrice: z.number(),
  costBasis: z.number(),
  realisedPnl: z.number(),
  fillCount: z.number(),
});

export const SnapshotSchema = z.object({
  dayKey: z.string(),
  positions: z.record(z.string(), z.array(PositionSchema)),
});

export type PositionSnapshot = z.infer<typeof SnapshotSchema>;

export function toSnapshot(dayKey: string, book: PositionBook): PositionSnapshot {
  const positions: Record<string, Position[]> = {};
  for (const [userId, bySymbol] of book) {
    const open = [...bySymbol.values()].filter((p) => p.netQty !== 0 || p.realisedPnl !== 0);
    if (open.length > 0) positions[userId] = open.map((p) => ({ ...p }));
  }
  return { dayKey, positions };
}

export function fromSnapshot(snapshot: PositionSnapshot): PositionBook {
  const book: PositionBook = new Map();
  for (const [userId, list] of Object.entries(snapshot.positions)) {
    book.set(userId, new Map(list.map((p) => [p.symbol, { ...p }])));
  }
  return book;
}

// Start of a new trading day: today's P&L starts from zero. Open positions
// carry over, re-based to the latest mark so yesterday's moves don't count
// against today's loss limit. Flat positions are dropped.
export function rollToNewDay(
  book: PositionBook,
  markFor: (symbol: string) => number | undefined
): void {
  for (const [userId, bySymbol] of book) {
    for (const [symbol, p] of bySymbol) {
      if (p.netQty === 0) {
        bySymbol.delete(symbol);
        continue;
      }
      const mark = markFor(symbol);
      if (mark && mark > 0) p.avgPrice = mark;
      p.costBasis = p.netQty * p.avgPrice;
      p.realisedPnl = 0;
    }
    if (bySymbol.size === 0) book.delete(userId);
  }
}
