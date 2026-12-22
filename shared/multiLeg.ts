/**
 * Legs of the multi-leg strategies that trade more than one symbol (PAIRS, BASKET; ADR 0021).
 * The order itself is the first leg; these helpers give the others. The ticket validates them,
 * the OMS prices and risk-checks them, and the algo host works them.
 */

export type LegSide = "BUY" | "SELL";

export interface LegSpec {
  readonly asset: string;
  readonly side: LegSide;
  readonly quantity: number;
}

/** An upper-case ticker: a letter, then up to eleven letters, digits, dots or dashes. */
export const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,11}$/;

export const MAX_BASKET_LEGS = 10;
export const MAX_LEG_QUANTITY = 1_000_000;

export type LegsParse =
  | { readonly ok: true; readonly legs: readonly LegSpec[] }
  | { readonly ok: false; readonly error: string };

export const oppositeSide = (side: LegSide): LegSide => (side === "BUY" ? "SELL" : "BUY");

const SIDES: Readonly<Record<string, LegSide>> = { BUY: "BUY", B: "BUY", SELL: "SELL", S: "SELL" };

const validQuantity = (quantity: number): boolean =>
  Number.isInteger(quantity) && quantity > 0 && quantity <= MAX_LEG_QUANTITY;

function parseLeg(item: string): LegSpec | string {
  const [symbol = "", side = "", qty = ""] = item.split(":").map((p) => p.trim().toUpperCase());
  if (!SYMBOL_PATTERN.test(symbol)) return `"${item}": not a symbol`;
  if (!Object.hasOwn(SIDES, side)) return `"${item}": side must be BUY or SELL`;
  const quantity = Number(qty);
  return validQuantity(quantity)
    ? { asset: symbol, side: SIDES[side], quantity }
    : `"${item}": quantity must be a whole number from 1 to ${MAX_LEG_QUANTITY}`;
}

/**
 * Parses basket legs written as `SYMBOL:SIDE:QUANTITY`, separated by commas or semicolons, for
 * example `MSFT:BUY:200, GOOGL:SELL:50`.
 */
export function parseLegs(text: string): LegsParse {
  const items = text
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0) return { ok: false, error: "add at least one leg" };
  if (items.length > MAX_BASKET_LEGS) {
    return { ok: false, error: `at most ${MAX_BASKET_LEGS} legs` };
  }
  const parsed = items.map(parseLeg);
  const error = parsed.find((p): p is string => typeof p === "string");
  return error ? { ok: false, error } : { ok: true, legs: parsed as LegSpec[] };
}

/** The second leg's quantity for a pair: the first leg's quantity times the hedge ratio. */
export const pairQuantity = (quantity: number, hedgeRatio: number): number =>
  Math.max(1, Math.round(quantity * hedgeRatio));

type Params = Readonly<Record<string, unknown>>;
interface OrderSide {
  readonly side: LegSide;
  readonly quantity: number;
}

function pairsLegs(params: Params, order: OrderSide): LegSpec[] {
  const asset = String(params.pairSymbol ?? "").toUpperCase();
  const ratio = Number(params.hedgeRatio ?? 1);
  if (!SYMBOL_PATTERN.test(asset) || !(ratio > 0)) return [];
  return [{ asset, side: oppositeSide(order.side), quantity: pairQuantity(order.quantity, ratio) }];
}

function basketLegs(params: Params): LegSpec[] {
  const parsed = parseLegs(String(params.legs ?? ""));
  return parsed.ok ? [...parsed.legs] : [];
}

const EXTRA_LEGS: Readonly<Record<string, (params: Params, order: OrderSide) => LegSpec[]>> = {
  PAIRS: pairsLegs,
  BASKET: basketLegs,
};

/** The legs a strategy trades besides the order's own asset, side and quantity. */
export const extraLegs = (strategy: string, params: Params, order: OrderSide): LegSpec[] =>
  EXTRA_LEGS[strategy.toUpperCase()]?.(params, order) ?? [];
