import { extraLegs, type LegSide, type LegSpec } from "#veta/multi-leg";

/**
 * Pre-trade checks for the legs a multi-leg order trades besides its own symbol (PAIRS, BASKET;
 * ADR 0021). Each leg must be in a different symbol, within the user's quantity limit, priced
 * and accepted by the risk engine; its notional counts towards the daily limit.
 */

export interface MultiLegOrder {
  readonly strategy?: string;
  readonly algoParams?: Readonly<Record<string, unknown>>;
  readonly asset: string;
  readonly side: LegSide;
  readonly quantity: number;
}

export interface ExtraLegDeps {
  priceFor(symbol: string): Promise<number | undefined>;
  /** The risk engine's reasons for refusing the leg, or null when it is allowed. */
  riskCheck(leg: LegSpec, price: number): Promise<string | null>;
}

export type ExtraLegsResult =
  | { readonly ok: true; readonly notional: number; readonly legs: readonly LegSpec[] }
  | { readonly ok: false; readonly reason: string };

interface PricedLeg {
  readonly leg: LegSpec;
  readonly price: number | undefined;
}

function shapeProblem(asset: string, legs: readonly LegSpec[], maxQty: number): string | null {
  const symbols = [asset, ...legs.map((l) => l.asset)];
  if (new Set(symbols).size !== symbols.length) return "Each leg must be in a different symbol";
  const big = legs.find((l) => l.quantity > maxQty);
  return big ? `Leg ${big.asset} quantity ${big.quantity} exceeds your limit of ${maxQty}` : null;
}

const isPriced = (p: PricedLeg): p is { leg: LegSpec; price: number } =>
  p.price !== undefined && Number.isFinite(p.price) && p.price > 0;

async function firstRiskReason(
  priced: readonly { leg: LegSpec; price: number }[],
  deps: ExtraLegDeps
): Promise<string | null> {
  const reasons = await Promise.all(priced.map((p) => deps.riskCheck(p.leg, p.price)));
  const index = reasons.findIndex((r) => r !== null);
  return index < 0 ? null : `Leg ${priced[index].leg.asset}: ${reasons[index]}`;
}

const NO_EXTRA_LEGS: ExtraLegsResult = { ok: true, notional: 0, legs: [] };

const legsOf = (order: MultiLegOrder): LegSpec[] =>
  extraLegs(order.strategy ?? "", order.algoParams ?? {}, order);

async function priceLegs(legs: readonly LegSpec[], deps: ExtraLegDeps): Promise<ExtraLegsResult> {
  const priced = await Promise.all(
    legs.map(async (leg) => ({ leg, price: await deps.priceFor(leg.asset) }))
  );
  const unpriced = priced.find((p) => !isPriced(p));
  if (unpriced) {
    return { ok: false, reason: `No reference price available for ${unpriced.leg.asset}` };
  }
  const valid = priced.filter(isPriced);
  const risk = await firstRiskReason(valid, deps);
  if (risk) return { ok: false, reason: risk };
  return { ok: true, notional: valid.reduce((sum, p) => sum + p.leg.quantity * p.price, 0), legs };
}

export async function checkExtraLegs(
  order: MultiLegOrder,
  maxQty: number,
  deps: ExtraLegDeps
): Promise<ExtraLegsResult> {
  const legs = legsOf(order);
  if (legs.length === 0) return NO_EXTRA_LEGS;
  const problem = shapeProblem(order.asset, legs, maxQty);
  return problem ? { ok: false, reason: problem } : priceLegs(legs, deps);
}
