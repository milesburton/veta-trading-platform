// Child orders, expiries and some fills carry no desk; they take their parent order's desk
// (ADR 0022). Recent orders are remembered; older ones are looked up (the journal reads its
// table; the gateway has no store and remembers only what it has seen).

export type DeskLookup = (orderId: string) => Promise<string | null>;

export interface DeskResolver {
  /** The event's own desk, else its order's desk, else null. */
  resolve(orderId: string | null, desk: string | null): Promise<string | null>;
}

export function createDeskResolver(lookup: DeskLookup, maxOrders = 50_000): DeskResolver {
  const known = new Map<string, string>();

  const remember = (orderId: string, desk: string) => {
    known.delete(orderId);
    known.set(orderId, desk);
    if (known.size > maxOrders) known.delete(known.keys().next().value as string);
  };

  const lookUp = async (orderId: string) => {
    const desk = await lookup(orderId).catch(() => null);
    if (desk) remember(orderId, desk);
    return desk;
  };

  return {
    async resolve(orderId, desk) {
      if (!orderId) return desk;
      if (desk) {
        remember(orderId, desk);
        return desk;
      }
      return known.get(orderId) ?? lookUp(orderId);
    },
  };
}
