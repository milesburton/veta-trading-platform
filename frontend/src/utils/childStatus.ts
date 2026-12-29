import type { ChildOrder, OrderStatus } from "@veta/frontend/types.ts";

export type ChildDisplayStatus = OrderStatus | "resting";

/** A child waiting on the venue at its limit price (ADR 0018), with time and quantity left. */
export function isResting(child: ChildOrder, now: number): boolean {
  return (
    child.status === "working" && (child.restsUntil ?? 0) > now && child.filled < child.quantity
  );
}

export function childDisplayStatus(child: ChildOrder, now: number): ChildDisplayStatus {
  return isResting(child, now) ? "resting" : child.status;
}

/** What a resting child still has waiting on the venue; 0 when it is not resting. */
export function restingQty(child: ChildOrder, now: number): number {
  return isResting(child, now) ? child.quantity - child.filled : 0;
}
