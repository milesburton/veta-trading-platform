export interface SideTotals {
  readonly qty: number;
  readonly notional: number;
}

/** A child's fills: `qty` counts its done record too, `fillQty` and `notional` only fills. */
export interface ChildTotals {
  readonly qty: number;
  readonly fillQty: number;
  readonly notional: number;
}

export interface OrderProgressSummary {
  readonly orderId: string;
  readonly filledQty: number;
  readonly avgFillPrice: number;
  readonly filledChildIds: readonly string[];
  readonly doneChildIds: readonly string[];
  /** Fills by side, for orders whose children trade both ways (market making). */
  readonly sides: { readonly buy: SideTotals; readonly sell: SideTotals };
  /** Fills by child, for orders that work several linked legs (ADR 0021). */
  readonly children: Readonly<Record<string, ChildTotals>>;
}

// A child's done record carries its total fill, which can arrive before the
// fill itself, so each child counts the larger of the two.
export function summariseFills(
  orderId: string,
  rows: readonly (readonly unknown[])[],
  doneRows: readonly (readonly unknown[])[] = []
): OrderProgressSummary {
  const fills = rows.map(([childId, filledQty, fillPrice, , side]) => ({
    childId: typeof childId === "string" ? childId : null,
    qty: Number(filledQty ?? 0) || 0,
    price: Number(fillPrice ?? 0) || 0,
    side: side === "BUY" ? ("BUY" as const) : side === "SELL" ? ("SELL" as const) : null,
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
    sides: { buy: sideTotals(fills, "BUY"), sell: sideTotals(fills, "SELL") },
    children: Object.fromEntries(
      [...childIds].map((id) => [id, childTotals(fills, id, done.get(id) ?? 0)])
    ),
  };
}

const childTotals = (
  fills: readonly { childId: string | null; qty: number; price: number }[],
  childId: string,
  doneQty: number
): ChildTotals => {
  const own = fills.filter((f) => f.childId === childId);
  const fillQty = own.reduce((sum, f) => sum + f.qty, 0);
  return {
    qty: Math.max(fillQty, doneQty),
    fillQty,
    notional: Number(own.reduce((sum, f) => sum + f.qty * f.price, 0).toFixed(4)),
  };
};

const sideTotals = (
  fills: readonly { qty: number; price: number; side: "BUY" | "SELL" | null }[],
  side: "BUY" | "SELL"
): SideTotals => {
  const own = fills.filter((f) => f.side === side);
  return {
    qty: own.reduce((sum, f) => sum + f.qty, 0),
    notional: Number(own.reduce((sum, f) => sum + f.qty * f.price, 0).toFixed(4)),
  };
};

export function decodeOrderId(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
