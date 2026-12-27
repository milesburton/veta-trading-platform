import type { IJsonModel } from "flexlayout-react";

// Saved copies of preset workspaces keep the channel wiring they were saved with. This
// copies each panel's incoming/outgoing channel from the current template, matched by tab
// id, and leaves the user's arrangement alone.

interface JsonNode {
  readonly type?: string;
  readonly id?: string;
  config?: Record<string, unknown>;
  readonly children?: JsonNode[];
}

const CHANNEL_KEYS = ["incoming", "outgoing"] as const;

/** Bump when preset templates change their channel wiring or panels, to update saved copies once. */
export const CHANNEL_WIRING_VERSION = 2;

const roots = (model: IJsonModel): JsonNode[] => [
  model.layout as JsonNode,
  ...((model.borders ?? []) as JsonNode[]),
];

const tabs = (node: JsonNode): JsonNode[] =>
  node.type === "tab" ? [node] : (node.children ?? []).flatMap(tabs);

const allTabs = (model: IJsonModel): JsonNode[] => roots(model).flatMap(tabs);

function copyChannels(tab: JsonNode, from: JsonNode): boolean {
  const config = { ...tab.config };
  for (const key of CHANNEL_KEYS) {
    const want = from.config?.[key];
    if (want === undefined) delete config[key];
    else config[key] = want;
  }
  const changed = CHANNEL_KEYS.some((key) => config[key] !== tab.config?.[key]);
  if (changed) tab.config = config;
  return changed;
}

export function syncPresetChannels(
  saved: IJsonModel,
  template: IJsonModel
): { model: IJsonModel; changed: boolean } {
  const wanted = new Map(allTabs(template).map((t) => [t.id, t]));
  const model = structuredClone(saved);
  const changed = allTabs(model)
    .map((tab) => (wanted.has(tab.id) ? copyChannels(tab, wanted.get(tab.id) as JsonNode) : false))
    .some(Boolean);
  return { model, changed };
}
