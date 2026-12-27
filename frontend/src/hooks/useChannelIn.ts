import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import type { ChannelData } from "@veta/frontend/store/channelsSlice.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

/**
 * Returns the current data from the panel's incoming channel.
 * Falls back to the global ui.selectedAsset when there is no incoming channel or no
 * instrument on it yet.
 */
export function useChannelIn(): ChannelData {
  const { incoming } = useChannelContext();
  const channelData = useAppSelector((s) => (incoming !== null ? s.channels.data[incoming] : null));
  const legacyAsset = useAppSelector((s) => s.ui.selectedAsset);

  // A channel nobody has broadcast an instrument on yet shows the global selection, so a
  // linked panel is not empty on load.
  return {
    selectedAsset: channelData?.selectedAsset ?? legacyAsset,
    selectedOrderId: channelData?.selectedOrderId ?? null,
  };
}
