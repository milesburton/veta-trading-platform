import type { ChildDoneReason, OrderChild, OrderChildDone } from "#veta/schemas/orders";

export function childDoneEvent(
  child: OrderChild,
  filledQty: number,
  reason: ChildDoneReason,
  now: number
): OrderChildDone {
  return {
    childId: child.childId,
    parentOrderId: child.parentOrderId,
    ...(child.clientOrderId ? { clientOrderId: child.clientOrderId } : {}),
    ...(child.userId ? { userId: child.userId } : {}),
    algo: child.algo,
    asset: child.asset,
    side: child.side,
    quantity: child.quantity,
    filledQty: Math.max(0, Math.min(filledQty, child.quantity)),
    reason,
    ts: now,
  };
}

export function childDoneEventsEnabled(env: Record<string, string | undefined>): boolean {
  return env.EMS_CHILD_DONE_EVENTS === "true";
}
