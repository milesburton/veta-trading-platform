import { z } from "zod";

export const PricesSchema = z.record(z.string(), z.number());

export const OrderEventDataSchema = z.object({
  clientOrderId: z.string().nullish(),
  remainingQty: z.number().optional(),
  filledQty: z.number().optional(),
  avgFillPrice: z.number().optional(),
  reason: z.string().optional(),
});

type OrderEventInterpretation =
  | {
      kind: "filled";
      clientOrderId: string | null | undefined;
      terminal: boolean;
      filledQty: number;
      avgFillPrice: number;
    }
  | { kind: "terminated"; clientOrderId: string | null | undefined }
  | { kind: "rejected"; clientOrderId: string | null | undefined; reason: string }
  | { kind: "ignored" }
  | { kind: "malformed"; issues: z.ZodIssue[] };

const TERMINATING_TOPICS: ReadonlySet<string> = new Set(["orders.cancelled", "orders.expired"]);

export function interpretOrderEvent(topic: string, data: unknown): OrderEventInterpretation {
  const isFill = topic === "orders.filled";
  const isRejection = topic === "orders.rejected";
  if (!isFill && !isRejection && !TERMINATING_TOPICS.has(topic)) return { kind: "ignored" };

  const parsed = OrderEventDataSchema.safeParse(data);
  if (!parsed.success) return { kind: "malformed", issues: parsed.error.issues };

  const { clientOrderId, remainingQty, filledQty, avgFillPrice, reason } = parsed.data;
  if (isRejection) return { kind: "rejected", clientOrderId, reason: reason ?? "unknown" };
  return isFill
    ? {
        kind: "filled",
        clientOrderId,
        terminal: remainingQty === undefined || remainingQty <= 0,
        filledQty: filledQty ?? 0,
        avgFillPrice: avgFillPrice ?? 0,
      }
    : { kind: "terminated", clientOrderId };
}
