import type {
  GridPivotRequest,
  GridPivotResult,
  GridSummary,
  PivotField,
} from "../types/grid-query.ts";

type Row = Record<string, unknown>;

export const PIVOT_FIELDS: readonly PivotField[] = [
  "asset",
  "side",
  "strategy",
  "status",
  "desk",
  "userId",
];

export function isPivotField(value: unknown): value is PivotField {
  return PIVOT_FIELDS.includes(value as PivotField);
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

function currencyOf(asset: string): string {
  return asset.includes("/") ? (asset.split("/")[1] ?? "USD") : "USD";
}

// Value and price are null when a total would mix currencies or instruments.
export function summariseOrders(rows: readonly Row[]): GridSummary {
  const assets = new Set(rows.map((r) => String(r.asset ?? "")));
  const currencies = new Set([...assets].map(currencyOf));
  const currency = currencies.size === 1 ? [...currencies][0] : null;

  const fills = rows
    .flatMap((r) => (r.children ?? []) as Row[])
    .map((c) => ({ qty: num(c.filledQty ?? c.filled), price: num(c.avgFillPrice) }))
    .filter((f) => f.qty > 0 && f.price > 0);
  const pricedQty = sum(fills.map((f) => f.qty));
  const value = sum(fills.map((f) => f.qty * f.price));

  const quantity = sum(rows.map((r) => num(r.quantity)));
  const filled = sum(rows.map((r) => num(r.filled)));
  return {
    orders: rows.length,
    quantity,
    filled,
    fillPct: quantity > 0 ? Math.min(1, filled / quantity) : 0,
    avgQuantity: rows.length > 0 ? quantity / rows.length : 0,
    filledValue: currency ? value : null,
    currency,
    avgFillPrice: assets.size === 1 && pricedQty > 0 ? value / pricedQty : null,
  };
}

function groupBy(rows: readonly Row[], field: PivotField): Map<string, Row[]> {
  return rows.reduce((groups, row) => {
    const value = row[field];
    const key = value === null || value === undefined || value === "" ? "n/a" : String(value);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
    return groups;
  }, new Map<string, Row[]>());
}

export function pivotOrders(rows: readonly Row[], request: GridPivotRequest): GridPivotResult {
  const { rowField, columnField } = request;
  const columns = columnField ? [...groupBy(rows, columnField).keys()].sort() : [];
  return {
    columns,
    columnTotals: columnField
      ? Object.fromEntries(
          [...groupBy(rows, columnField)].map(([key, group]) => [key, summariseOrders(group)])
        )
      : {},
    rows: [...groupBy(rows, rowField)]
      .map(([key, group]) => ({
        key,
        total: summariseOrders(group),
        cells: columnField
          ? Object.fromEntries(
              [...groupBy(group, columnField)].map(([col, cell]) => [col, summariseOrders(cell)])
            )
          : {},
      }))
      .sort((a, b) => b.total.orders - a.total.orders || a.key.localeCompare(b.key)),
  };
}
