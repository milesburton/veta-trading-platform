// A breaker fires once per breach. It re-arms only when the value is back
// inside this fraction of the limit, so a value hovering at the limit does not
// fire again every cooldown. See /platform/services/risk-engine/.
export const REARM_FRACTION = 0.8;

export function moveRearmed(movePct: number, haltMovePercent: number): boolean {
  return movePct < haltMovePercent * REARM_FRACTION;
}

// maxDailyLoss is negative, so recovering means P&L above 80% of it.
export function pnlRearmed(pnl: number, maxDailyLoss: number): boolean {
  return pnl > maxDailyLoss * REARM_FRACTION;
}

export function clearLatches(latched: Set<string>, type: string): void {
  for (const key of latched) {
    if (key.startsWith(`${type}:`)) latched.delete(key);
  }
}
