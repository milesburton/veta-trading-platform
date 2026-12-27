import type { ChannelData } from "@veta/frontend/store/channelsSlice.ts";

// Picking an order also selects its instrument, so charts and depth on the same channel
// follow the order. Clearing the selection leaves the instrument where it was.
export function orderSelection(
  orders: readonly { id: string; asset?: string }[],
  id: string | null
): Partial<ChannelData> {
  const asset = id === null ? undefined : orders.find((o) => o.id === id)?.asset;
  return asset ? { selectedOrderId: id, selectedAsset: asset } : { selectedOrderId: id };
}
