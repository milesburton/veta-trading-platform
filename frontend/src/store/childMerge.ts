import type { ChildOrder } from "@veta/frontend/types.ts";

/**
 * Folds a later event for a child into what the store holds. A resting child (ADR 0018) fills
 * many times: fills add up, commission is summed and the average price is weighted, and it stays
 * working until it is fully filled. A slice event that arrives after a fill keeps the fill.
 */

const weightedAvg = (existing: ChildOrder, incoming: ChildOrder): number => {
  const added = incoming.filled - existing.filled;
  const before = (existing.avgFillPrice ?? 0) * existing.filled;
  return (before + (incoming.avgFillPrice ?? 0) * added) / incoming.filled;
};

/** Running totals when `incoming` is a further fill of a child that had already filled. */
function accumulated(existing: ChildOrder, incoming: ChildOrder): Partial<ChildOrder> {
  if (existing.filled === 0 || incoming.filled <= existing.filled) return {};
  return {
    avgFillPrice: weightedAvg(existing, incoming),
    commissionUSD: (existing.commissionUSD ?? 0) + (incoming.commissionUSD ?? 0),
  };
}

const stillResting = (child: ChildOrder): boolean =>
  child.restsUntil !== undefined && child.status === "filled" && child.filled < child.quantity;

export function mergeChild(existing: ChildOrder, incoming: ChildOrder): ChildOrder {
  const restsUntil = incoming.restsUntil ?? existing.restsUntil;
  if (incoming.filled < existing.filled) return { ...existing, restsUntil };
  const merged = { ...existing, ...incoming, restsUntil, ...accumulated(existing, incoming) };
  return stillResting(merged) ? { ...merged, status: "working" } : merged;
}
