import { z } from "zod";

export const NO_SIDE_FILLS = { buy: { qty: 0, notional: 0 }, sell: { qty: 0, notional: 0 } };

export const OrderProgressSchema = z.object({
  orderId: z.string(),
  filledQty: z.number().nonnegative(),
  avgFillPrice: z.number().nonnegative(),
  filledChildIds: z.array(z.string()),
  doneChildIds: z.array(z.string()).default([]),
  sides: z
    .object({
      buy: z.object({ qty: z.number().nonnegative(), notional: z.number() }),
      sell: z.object({ qty: z.number().nonnegative(), notional: z.number() }),
    })
    .default(NO_SIDE_FILLS),
  children: z
    .record(
      z.string(),
      z.object({
        qty: z.number().nonnegative(),
        fillQty: z.number().nonnegative(),
        notional: z.number(),
      })
    )
    .default({}),
});

export type OrderProgress = z.infer<typeof OrderProgressSchema>;

export type ProgressReader = (orderId: string) => Promise<OrderProgress | null>;

export interface InFlightChild {
  readonly childId: string;
  readonly quantity: number;
  readonly sentAt: number;
  /**
   * Set for a child that rests at its venue (a dark probe) until this time. It stays in flight
   * through partial fills, until its done record arrives or this time has passed.
   */
  readonly restsUntil?: number;
}

export interface SliceBudget {
  readonly progress: OrderProgress;
  readonly inFlight: InFlightChild | null;
  readonly remaining: number;
}

export interface TrackedOrder {
  readonly orderId: string;
  readonly clientOrderId?: string;
  readonly userId?: string;
  readonly asset: string;
  readonly side: "BUY" | "SELL";
  readonly quantity: number;
  readonly expiresAt: number;
}

export type OrderOutcome = "working" | "complete" | "expired";

export const CHILD_SETTLE_MS = Number(process.env.ALGO_CHILD_SETTLE_MS) || 3_000;

export function journalBaseUrl(): string {
  const host = process.env.JOURNAL_HOST ?? "localhost";
  const port = process.env.JOURNAL_PORT ?? "5009";
  return `http://${host}:${port}`;
}

export function createProgressReader(
  baseUrl: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 2_000
): ProgressReader {
  return async (orderId) => {
    try {
      const res = await fetchFn(
        `${baseUrl}/journal/order/${encodeURIComponent(orderId)}/progress`,
        { signal: AbortSignal.timeout(timeoutMs) }
      );
      if (!res.ok) {
        await res.body?.cancel();
        return null;
      }
      const parsed = OrderProgressSchema.safeParse(await res.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };
}

const isFinished = (inFlight: InFlightChild, progress: OrderProgress): boolean =>
  progress.doneChildIds.includes(inFlight.childId) ||
  (inFlight.restsUntil === undefined && progress.filledChildIds.includes(inFlight.childId));

export function settleInFlight(
  inFlight: InFlightChild | null,
  progress: OrderProgress,
  now: number,
  settleMs = CHILD_SETTLE_MS
): InFlightChild | null {
  if (!inFlight || isFinished(inFlight, progress)) return null;
  return now < (inFlight.restsUntil ?? inFlight.sentAt) + settleMs ? inFlight : null;
}

export function remainingQty(
  quantity: number,
  progress: OrderProgress,
  inFlight: InFlightChild | null
): number {
  return Math.max(0, quantity - progress.filledQty - (inFlight?.quantity ?? 0));
}

export async function readSliceBudget(
  readProgress: ProgressReader,
  orderId: string,
  quantity: number,
  inFlight: InFlightChild | null,
  now: number
): Promise<SliceBudget | null> {
  const progress = await readProgress(orderId);
  if (!progress) return null;
  const settled = settleInFlight(inFlight, progress, now);
  return { progress, inFlight: settled, remaining: remainingQty(quantity, progress, settled) };
}

export function classifyOrder(
  order: TrackedOrder,
  progress: OrderProgress | null,
  now: number
): OrderOutcome {
  if (progress && progress.filledQty >= order.quantity) return "complete";
  return now >= order.expiresAt ? "expired" : "working";
}

const fillTotals = (progress: OrderProgress | null) =>
  progress
    ? { filledQty: progress.filledQty, avgFillPrice: progress.avgFillPrice }
    : { filledQty: 0, avgFillPrice: 0 };

/** Why the host ended an order early; absent when it ran out of time. */
export type EndReason = "complete" | "stopped";

export function expiredEvent(
  order: TrackedOrder,
  algo: string,
  progress: OrderProgress | null,
  now: number,
  reason?: EndReason
) {
  return {
    orderId: order.orderId,
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    algo,
    asset: order.asset,
    side: order.side,
    quantity: order.quantity,
    ...fillTotals(progress),
    ...(reason ? { reason } : {}),
    ts: now,
  };
}

export function completeHeartbeat(
  order: TrackedOrder,
  algo: string,
  progress: OrderProgress,
  now: number
) {
  return {
    algo,
    orderId: order.orderId,
    event: "complete",
    asset: order.asset,
    filled: progress.filledQty,
    avgFillPrice: progress.avgFillPrice.toFixed(4),
    ts: now,
  };
}
