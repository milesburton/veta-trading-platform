export interface ArchivedExecution {
  execId: string;
  clOrdId: string;
  origClOrdId: string;
  symbol: string;
  side: string;
  cumQty: number;
  avgPx: number;
  lastQty: number;
  lastPx: number;
  leavesQty: number;
  commission: number;
  transactTime: string;
  ts: number;
}

export function fillEventId(childId: string, execId: string): string {
  return `orders.filled:${childId}:${execId}`;
}

const MAX_TIMESTAMP_GAP_MS = 2_000;

function parseTransactTime(value: string): number {
  return Date.parse(value.replace(/^(\d{4})(\d{2})(\d{2})-([\d:.]+)$/, "$1-$2-$3T$4Z"));
}

export function isOverwritten(ex: Pick<ArchivedExecution, "transactTime" | "ts">): boolean {
  return !(Math.abs(parseTransactTime(ex.transactTime) - ex.ts) <= MAX_TIMESTAMP_GAP_MS);
}

export function missingFillPayloads(
  executions: readonly ArchivedExecution[],
  existingEventIds: ReadonlySet<string>
): Record<string, unknown>[] {
  return executions
    .filter((ex) => !isOverwritten(ex) && !existingEventIds.has(fillEventId(ex.clOrdId, ex.execId)))
    .map((ex) => ({
      execId: ex.execId,
      childId: ex.clOrdId,
      parentOrderId: ex.origClOrdId,
      asset: ex.symbol,
      side: ex.side === "1" ? "BUY" : "SELL",
      filledQty: ex.lastQty,
      avgFillPrice: ex.lastPx,
      remainingQty: ex.leavesQty,
      commissionUSD: ex.commission,
      ts: ex.ts,
      _reconciled: true,
    }));
}
