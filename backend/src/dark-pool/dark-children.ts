import type { OrderChild } from "#veta/schemas/orders";
import { type DarkFill, type DarkOrder, minFill } from "./dark-pool-matching.ts";

/**
 * Algo child orders that probe the dark pool (issue #1464). See platform/dark-pool for how a
 * child is admitted, how long it rests, and how simulated contra liquidity fills it.
 */

export const isDarkChild = (child: OrderChild): boolean => child.marketType === "dark";

/** A child rests until its own expiry, never longer than `maxRestMs`. Null if it cannot rest. */
export function admitDarkChild(
  child: OrderChild,
  now: number,
  maxRestMs: number
): DarkOrder | null {
  const deadlineAt = Math.min(child.expiresAt ?? now + maxRestMs, now + maxRestMs);
  if (child.limitPrice === undefined || deadlineAt <= now) return null;
  return {
    orderId: child.childId,
    clientOrderId: child.clientOrderId,
    userId: child.userId,
    asset: child.asset,
    side: child.side,
    quantity: child.quantity,
    remainingQty: child.quantity,
    limitPrice: child.limitPrice,
    admittedAt: now,
    deadlineAt,
    strategy: child.algo,
    desk: child.desk,
    minQty: child.minQty,
    child,
  };
}

export interface ContraConfig {
  readonly enabled: boolean;
  /** Chance per match cycle that a natural counterparty arrives, for a liquid symbol. */
  readonly rate: number;
  /** Per-minute traded volume at which a symbol counts as liquid; less liquid ones see fewer. */
  readonly liquidVolumePerMinute: number;
  /** Mean contra size, in minutes of the symbol's traded volume. */
  readonly sizeMinutes: number;
}

export function contraConfigFrom(env: Record<string, string | undefined>): ContraConfig {
  return {
    enabled: env.DARK_POOL_SIM_CONTRA !== "false",
    rate: Number(env.DARK_POOL_CONTRA_RATE) || 0.08,
    liquidVolumePerMinute: Number(env.DARK_POOL_CONTRA_LIQUID_VOLUME) || 50_000,
    sizeMinutes: Number(env.DARK_POOL_CONTRA_SIZE_MINUTES) || 0.1,
  };
}

/** Chance a counterparty arrives this cycle: the full rate for a liquid symbol, less below. */
export function contraChance(volumePerMinute: number, config: ContraConfig): number {
  const liquidity = Math.sqrt(Math.max(0, volumePerMinute) / config.liquidVolumePerMinute);
  return config.rate * Math.min(1, liquidity);
}

const priceAllowsMid = (order: DarkOrder, midPrice: number): boolean =>
  order.side === "BUY" ? order.limitPrice >= midPrice : order.limitPrice <= midPrice;

/**
 * Quantity a simulated natural counterparty takes from a resting child this cycle, or 0. The
 * counterparty's size is exponential with a mean of `sizeMinutes` of traded volume, and a cross
 * smaller than the child's MinQty does not happen.
 */
export function contraQty(
  order: DarkOrder,
  midPrice: number,
  volumePerMinute: number,
  now: number,
  config: ContraConfig,
  random: () => number
): number {
  const eligible = [
    config.enabled,
    order.child,
    now < order.deadlineAt,
    priceAllowsMid(order, midPrice),
  ].every(Boolean);
  if (!eligible || random() >= contraChance(volumePerMinute, config)) return 0;
  const size = Math.floor(-Math.log(1 - random()) * volumePerMinute * config.sizeMinutes);
  const qty = Math.min(size, order.remainingQty);
  return qty >= Math.max(1, minFill(order)) ? qty : 0;
}

export const CONTRA_ID = "DARK1-CONTRA";

/** A cross against the simulated counterparty, in the same shape as a pool match. */
export function contraFill(
  order: DarkOrder,
  qty: number,
  midPrice: number,
  execId: string,
  settlementDate: string,
  now: number
): DarkFill & { contra: true } {
  const own = { orderId: order.orderId, clientOrderId: order.clientOrderId, userId: order.userId };
  const other = { orderId: CONTRA_ID, clientOrderId: undefined, userId: undefined };
  const [buy, sell] = order.side === "BUY" ? [own, other] : [other, own];
  return {
    execId,
    buyOrderId: buy.orderId,
    sellOrderId: sell.orderId,
    buyClientOrderId: buy.clientOrderId,
    sellClientOrderId: sell.clientOrderId,
    buyUserId: buy.userId,
    sellUserId: sell.userId,
    asset: order.asset,
    matchedQty: qty,
    midPrice,
    settlementDate,
    ts: now,
    contra: true,
  };
}
