export interface OrderProgressSummary {
  readonly orderId: string;
  readonly filledQty: number;
  readonly avgFillPrice: number;
  readonly filledChildIds: readonly string[];
  readonly doneChildIds: readonly string[];
}

// A child's done record carries its total fill, which can arrive before the
// fill itself, so each child counts the larger of the two.
export function summariseFills(
  orderId: string,
  rows: readonly (readonly unknown[])[],
  doneRows: readonly (readonly unknown[])[] = []
): OrderProgressSummary {
  const fills = rows.map(([childId, filledQty, fillPrice]) => ({
    childId: typeof childId === "string" ? childId : null,
    qty: Number(filledQty ?? 0) || 0,
    price: Number(fillPrice ?? 0) || 0,
  }));
  const done = new Map<string, number>(
    doneRows.flatMap(([childId, filledQty]) =>
      typeof childId === "string" ? [[childId, Number(filledQty ?? 0) || 0] as const] : []
    )
  );
  const filledByChild = fills.reduce(
    (acc, f) => (f.childId ? acc.set(f.childId, (acc.get(f.childId) ?? 0) + f.qty) : acc),
    new Map<string, number>()
  );
  const unattributed = fills.filter((f) => !f.childId).reduce((sum, f) => sum + f.qty, 0);
  const childIds = new Set([...filledByChild.keys(), ...done.keys()]);
  const filledQty =
    unattributed +
    [...childIds].reduce(
      (sum, id) => sum + Math.max(filledByChild.get(id) ?? 0, done.get(id) ?? 0),
      0
    );
  const fillQty = fills.reduce((sum, f) => sum + f.qty, 0);
  const notional = fills.reduce((sum, f) => sum + f.qty * f.price, 0);
  return {
    orderId,
    filledQty,
    avgFillPrice: fillQty > 0 ? Number((notional / fillQty).toFixed(4)) : 0,
    filledChildIds: fills.flatMap((f) => (f.childId ? [f.childId] : [])),
    doneChildIds: [...done.keys()],
  };
}

export function decodeOrderId(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
