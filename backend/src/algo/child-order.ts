import type { z } from "zod";
import type { MsgProducer } from "#veta/messaging";
import type { OrderChildSchema } from "#veta/schemas/orders";

export type ChildOrderInput = z.input<typeof OrderChildSchema>;

// Typed so that a field the EMS would refuse fails to compile.
export async function sendChildOrder(
  producer: Pick<MsgProducer, "send"> | null,
  child: ChildOrderInput
): Promise<void> {
  await producer?.send("orders.child", child).catch(() => {});
}

export function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}
