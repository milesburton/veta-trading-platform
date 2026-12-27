import { useSignal } from "@preact/signals-react";
import { useDashboard } from "@veta/frontend/components/dashboard/DashboardContext.tsx";
import type { TabChannelConfig } from "@veta/frontend/components/dashboard/panelRegistry.ts";
import { useChannelContext } from "@veta/frontend/contexts/ChannelContext.tsx";
import type { Model, TabNode } from "flexlayout-react";
import { Actions } from "flexlayout-react";

function saveTabSetting(model: Model, instanceId: string, key: string, value: string): boolean {
  const node = model.getNodeById(instanceId) as TabNode | undefined;
  if (!node) return false;
  const cfg = node.getConfig() as TabChannelConfig;
  const settings = { ...cfg.settings, [key]: value };
  model.doAction(Actions.updateNodeAttributes(instanceId, { config: { ...cfg, settings } }));
  return true;
}

/**
 * A setting kept per panel tab and saved with the workspace layout, so two copies of
 * the same panel can be set differently. A popped-out panel starts from its saved
 * value; changes there last for that window.
 */
export function useTabSetting<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const { instanceId, settings } = useChannelContext();
  const { model, setModel } = useDashboard();
  const chosen = useSignal<T | null>(null);
  const saved = settings?.[key] as T | undefined;

  function set(next: T) {
    chosen.value = next;
    if (saveTabSetting(model, instanceId, key, next)) setModel(model);
  }

  return [chosen.value ?? saved ?? fallback, set];
}
