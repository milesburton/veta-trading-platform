import type { UnknownAction } from "@reduxjs/toolkit";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import type { ChannelData } from "@veta/frontend/store/channelsSlice.ts";
import { channelUpdated } from "@veta/frontend/store/channelsSlice.ts";
import { useAppDispatch } from "@veta/frontend/store/hooks.ts";
import { saveUiPrefs, setSelectedAsset } from "@veta/frontend/store/uiSlice.ts";
import { useCallback } from "react";

/**
 * Returns a broadcast function for the panel's outgoing channel. An instrument
 * choice is also written to the global ui.selectedAsset, which unlinked panels read.
 */
export function useChannelOut(): (patch: Partial<ChannelData>) => void {
  const { outgoing } = useChannelContext();
  const dispatch = useAppDispatch();

  return useCallback(
    (patch: Partial<ChannelData>) => {
      if (outgoing !== null) dispatch(channelUpdated({ channel: outgoing, patch }));
      // The global selection always follows, so panels without an incoming channel
      // track the latest pick instead of a stale one.
      if ("selectedAsset" in patch) {
        dispatch(setSelectedAsset(patch.selectedAsset ?? null));
        dispatch(saveUiPrefs() as unknown as UnknownAction);
      }
    },
    [outgoing, dispatch]
  );
}
