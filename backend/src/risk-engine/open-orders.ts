import type { WorkingOrder } from "./checks.ts";

export interface OrderEvent {
  userId?: string;
  clientOrderId?: string;
  orderId?: string;
  parentOrderId?: string;
  asset?: string;
  symbol?: string;
  side?: string;
  quantity?: number;
  filledQty?: number;
}

interface OpenOrder {
  userId: string;
  orderId: string;
  clientOrderId?: string;
  remaining: number;
}

const CLOSING_TOPICS: ReadonlySet<string> = new Set([
  "orders.expired",
  "orders.rejected",
  "orders.cancelled",
]);

const QTY_TOLERANCE = 1e-6;

export function createOpenOrderTracker(
  activeOrderCounts: Map<string, number>,
  workingOrders: WorkingOrder[]
): (topic: string, event: OrderEvent) => string | undefined {
  const byOrderId = new Map<string, OpenOrder>();
  const byClientId = new Map<string, OpenOrder>();

  const clientKey = (userId: string, clientOrderId: string) => `${userId}|${clientOrderId}`;

  function find(event: OrderEvent): OpenOrder | undefined {
    const orderId = event.parentOrderId ?? event.orderId;
    const order = orderId ? byOrderId.get(orderId) : undefined;
    if (order || !event.userId || !event.clientOrderId) return order;
    return byClientId.get(clientKey(event.userId, event.clientOrderId));
  }

  function open(event: OrderEvent): void {
    const orderId = event.orderId ?? event.clientOrderId;
    const { userId, clientOrderId } = event;
    if (!userId || !orderId || byOrderId.has(orderId)) return;
    const order = { userId, orderId, clientOrderId, remaining: event.quantity ?? Infinity };
    byOrderId.set(orderId, order);
    if (clientOrderId) byClientId.set(clientKey(userId, clientOrderId), order);
    activeOrderCounts.set(userId, (activeOrderCounts.get(userId) ?? 0) + 1);
  }

  function close(order: OpenOrder): void {
    byOrderId.delete(order.orderId);
    if (order.clientOrderId) byClientId.delete(clientKey(order.userId, order.clientOrderId));
    activeOrderCounts.set(
      order.userId,
      Math.max(0, (activeOrderCounts.get(order.userId) ?? 0) - 1)
    );
    const index = workingOrders.findIndex((o) => o.orderId === order.orderId);
    if (index >= 0) workingOrders.splice(index, 1);
  }

  return (topic, event) => {
    if (topic === "orders.submitted" || topic === "orders.routed") open(event);
    const order = find(event);
    const symbol = event.asset ?? event.symbol;
    if (topic === "orders.routed" && order && symbol && event.side) {
      const side = event.side as WorkingOrder["side"];
      workingOrders.push({ userId: order.userId, symbol, side, orderId: order.orderId });
    }
    if (order && topic === "orders.filled") {
      order.remaining -= event.filledQty ?? 0;
      if (order.remaining <= QTY_TOLERANCE) close(order);
    }
    if (order && CLOSING_TOPICS.has(topic)) close(order);
    return event.userId ?? order?.userId;
  };
}
