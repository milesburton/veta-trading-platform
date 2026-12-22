/** Shared scheduling helpers for plugins that work towards a target filled fraction. */

/** Quantity still due to reach `targetFraction` of the order, never negative. */
export const dueQty = (quantity: number, targetFraction: number, filledQty: number): number =>
  Math.max(0, Math.ceil(quantity * Math.min(1, Math.max(0, targetFraction))) - filledQty);

/** Share of the order's life already gone, 0 at arrival and 1 at expiry. */
export const elapsedFraction = (
  order: { readonly receivedAt: number; readonly expiresAt: number },
  now: number
): number => {
  const life = order.expiresAt - order.receivedAt;
  return life > 0 ? Math.min(1, Math.max(0, (now - order.receivedAt) / life)) : 1;
};

/**
 * Shares that keep to `pct` of market volume over `intervalMs`, given the market's volume rate
 * in shares per market minute (one market minute is one real minute).
 */
export const participationQty = (
  volumePerMinute: number,
  pct: number,
  intervalMs: number
): number => Math.floor((volumePerMinute * pct * intervalMs) / (100 * 60_000));
