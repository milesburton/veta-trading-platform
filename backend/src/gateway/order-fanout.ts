import { type EntitledRow, deskMask } from "#veta/entitlements";
import { logger } from "#veta/logger";
import type { DeskResolver } from "../lib/order-desks.ts";

interface OrderEventFields {
  userId?: string;
  orderId?: string;
  parentOrderId?: string;
  desk?: unknown;
}

const orderIdOf = (v: OrderEventFields): string | null => v.orderId ?? v.parentOrderId ?? null;
const deskOf = (v: OrderEventFields): string | null => (typeof v.desk === "string" ? v.desk : null);

/** An order event's entitlement: its owner and its order's desk group. */
export const orderEventRow = (userId: string | null, desk: string | null): EntitledRow => ({
  userId,
  visibleTo: desk ? deskMask(desk) : 0n,
  requires: 0n,
});

const warnIfOwnerless = (topic: string, v: OrderEventFields): void => {
  if (!v.userId) logger.warn(`order event without userId on ${topic}, sent by group only`);
};

/** Sends an order event to its owner, admin, compliance and supervisors of its desk. */
export async function fanOutOrderEvent(
  topic: string,
  value: unknown,
  desks: DeskResolver,
  send: (row: EntitledRow, msg: unknown) => void
): Promise<void> {
  const v = value as OrderEventFields;
  warnIfOwnerless(topic, v);
  const desk = await desks.resolve(orderIdOf(v), deskOf(v));
  send(orderEventRow(v.userId ?? null, desk), { event: "orderEvent", topic, data: value });
}
