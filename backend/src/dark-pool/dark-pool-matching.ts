import type { OrderChild } from "#veta/schemas/orders";

export interface DarkOrder {
  orderId: string;
  clientOrderId?: string;
  userId?: string;
  asset: string;
  side: "BUY" | "SELL";
  quantity: number;
  remainingQty: number;
  limitPrice: number;
  admittedAt: number;
  deadlineAt: number;
  strategy: string;
  algoParams?: Record<string, unknown>;
  desk?: string;
  /** Smallest execution this order accepts (a dark MinQty), unless less than this is left. */
  minQty?: number;
  /** Set when the order is an algo child probing the pool rather than a whole parent. */
  child?: OrderChild;
}

export interface SymbolPool {
  buys: DarkOrder[];
  sells: DarkOrder[];
}

export interface DarkFill {
  execId: string;
  buyOrderId: string;
  sellOrderId: string;
  buyClientOrderId?: string;
  sellClientOrderId?: string;
  buyUserId?: string;
  sellUserId?: string;
  asset: string;
  matchedQty: number;
  midPrice: number;
  settlementDate: string;
  ts: number;
}

const isLive = (order: DarkOrder, now: number): boolean =>
  now < order.deadlineAt && order.remainingQty > 0;

/** The smallest fill this order takes: its MinQty, or all that is left if less. */
export const minFill = (order: DarkOrder): number =>
  Math.min(order.minQty ?? 0, order.remainingQty);

/** An algo child never crosses with another order from the same user. */
const isSelfMatch = (buy: DarkOrder, sell: DarkOrder): boolean =>
  [buy.child ?? sell.child, buy.userId, buy.userId === sell.userId].every(Boolean);

function crossQty(buy: DarkOrder, sell: DarkOrder, midPrice: number, now: number): number {
  const crossable = [
    isLive(buy, now),
    isLive(sell, now),
    buy.limitPrice >= midPrice,
    sell.limitPrice <= midPrice,
    !isSelfMatch(buy, sell),
  ].every(Boolean);
  const qty = crossable ? Math.min(buy.remainingQty, sell.remainingQty) : 0;
  return qty >= Math.max(1, minFill(buy), minFill(sell)) ? qty : 0;
}

/**
 * FIFO midpoint matching for one symbol's dark pool. Price is not used
 * for priority, every match crosses at the current midpoint, only
 * admission time and eligibility (does the resting order's limit allow a
 * trade at midPrice, is the cross at least each side's MinQty) determine
 * who matches. Mutates `pool` in place (filters out orders left with zero
 * remaining quantity, same as the order book itself), and returns the
 * fills generated this cycle.
 *
 * `execIdFactory` and `settlementDateFactory` are injected rather than
 * imported directly so this function has no I/O or global-counter
 * dependency of its own, callers supply their own id/date generation
 * (a monotonic counter and settlementDate("equity") in production, fixed
 * values in tests).
 */
export function matchSymbol(
  pool: SymbolPool,
  asset: string,
  midPrice: number,
  now: number,
  execIdFactory: () => string,
  settlementDateFactory: () => string
): DarkFill[] {
  pool.buys.sort((a, b) => a.admittedAt - b.admittedAt);
  pool.sells.sort((a, b) => a.admittedAt - b.admittedAt);

  const fills: DarkFill[] = [];
  for (const buy of pool.buys) {
    for (const sell of pool.sells) {
      const matchedQty = crossQty(buy, sell, midPrice, now);
      if (matchedQty <= 0) continue;
      buy.remainingQty -= matchedQty;
      sell.remainingQty -= matchedQty;
      fills.push({
        execId: execIdFactory(),
        buyOrderId: buy.orderId,
        sellOrderId: sell.orderId,
        buyClientOrderId: buy.clientOrderId,
        sellClientOrderId: sell.clientOrderId,
        buyUserId: buy.userId,
        sellUserId: sell.userId,
        asset,
        matchedQty,
        midPrice,
        settlementDate: settlementDateFactory(),
        ts: now,
      });
    }
  }

  pool.buys = pool.buys.filter((o) => o.remainingQty > 0);
  pool.sells = pool.sells.filter((o) => o.remainingQty > 0);

  return fills;
}

/** Child id, parent id and algo for a fill: the algo's own for a child, synthetic for a parent. */
function fillIdentity(fill: DarkFill, order: DarkOrder) {
  const child = order.child;
  return child
    ? { childId: child.childId, parentOrderId: child.parentOrderId, algo: child.algo }
    : { childId: `${order.orderId}-dark-${fill.ts}`, parentOrderId: order.orderId, algo: "DARK" };
}

/** Builds the orders.filled payload for one side of a dark-pool match. Dark pool trades carry no market impact or fees by construction. */
export function buildOrdersFilled(
  fill: DarkFill,
  side: "BUY" | "SELL",
  order: DarkOrder
): Record<string, unknown> {
  const isFullFill = order.remainingQty === 0;
  return {
    execId: `${fill.execId}-${side}`,
    ...fillIdentity(fill, order),
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    asset: fill.asset,
    side,
    requestedQty: order.quantity,
    filledQty: fill.matchedQty,
    remainingQty: order.remainingQty,
    avgFillPrice: fill.midPrice,
    midPrice: fill.midPrice,
    marketImpactBps: 0,
    venue: "DARK1",
    counterparty: "DARK1",
    liquidityFlag: "CROSS",
    commissionUSD: 0,
    secFeeUSD: 0,
    finraTafUSD: 0,
    totalFeeUSD: 0,
    settlementDate: fill.settlementDate,
    desk: order.desk ?? "equity",
    marketType: "dark",
    execType: isFullFill ? "2" : "1",
    ts: fill.ts,
  };
}

/** Builds the fix.execution payload for one side of a dark-pool match. */
export function buildFixExecution(
  fill: DarkFill,
  side: "BUY" | "SELL",
  order: DarkOrder
): Record<string, unknown> {
  const isFullFill = order.remainingQty === 0;
  const { childId, parentOrderId } = fillIdentity(fill, order);
  return {
    execId: `${fill.execId}-${side}`,
    clOrdId: childId,
    origClOrdId: parentOrderId,
    symbol: fill.asset,
    side: side === "BUY" ? "1" : "2",
    ordType: "2",
    execType: isFullFill ? "2" : "1",
    ordStatus: isFullFill ? "2" : "1",
    leavesQty: order.remainingQty,
    cumQty: order.quantity - order.remainingQty,
    avgPx: fill.midPrice,
    lastQty: fill.matchedQty,
    lastPx: fill.midPrice,
    venue: "DARK1",
    counterparty: "DARK1",
    commission: 0,
    settlDate: fill.settlementDate,
    transactTime: new Date(fill.ts).toISOString(),
    ts: fill.ts,
  };
}
