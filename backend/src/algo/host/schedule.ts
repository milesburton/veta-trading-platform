/** Shared scheduling helpers for plugins that work towards a target filled fraction. */

/** Quantity still due to reach `targetFraction` of the order, never negative. */
export const dueQty = (quantity: number, targetFraction: number, filledQty: number): number =>
  Math.max(0, Math.ceil(quantity * Math.min(1, Math.max(0, targetFraction))) - filledQty);
