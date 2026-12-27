import type { ChannelNumber } from "@veta/frontend/store/channelsSlice.ts";
import type { IJsonTabNode, Model, TabNode, TabSetNode } from "flexlayout-react";
import { Actions, DockLocation } from "flexlayout-react";

/** Where a popped-out tab sat, so it can go back exactly there when its window closes. */
export interface TabPlacement {
  tab: IJsonTabNode;
  tabsetId: string;
  index: number;
  selected: boolean;
}

export function capturePlacement(model: Model, instanceId: string): TabPlacement | null {
  const node = model.getNodeById(instanceId);
  if (node?.getType() !== "tab") return null;
  const tab = node as TabNode;
  const parent = tab.getParent() as TabSetNode | undefined;
  if (parent?.getType() !== "tabset") return null;
  return {
    tab: tab.toJson() as IJsonTabNode,
    tabsetId: parent.getId(),
    index: parent.getChildren().indexOf(tab),
    selected: parent.getSelectedNode() === tab,
  };
}

function firstTabsetId(model: Model): string | undefined {
  let id: string | undefined;
  model.visitNodes((node) => {
    if (!id && node.getType() === "tabset") id = node.getId();
  });
  return id;
}

function targetFor(model: Model, placement: TabPlacement): { id: string; index: number } | null {
  const original = model.getNodeById(placement.tabsetId);
  if (original?.getType() === "tabset") {
    const count = original.getChildren().length;
    return { id: original.getId(), index: Math.min(placement.index, count) };
  }
  const fallback = firstTabsetId(model);
  return fallback ? { id: fallback, index: -1 } : null;
}

/**
 * Puts a popped-out tab back with its id and config (channels, settings) intact: in its old
 * tabset and position if that still exists, else the first tabset. False if it is already back
 * or there is nowhere to put it.
 */
export function restorePlacement(model: Model, placement: TabPlacement): boolean {
  if (!placement.tab.id || model.getNodeById(placement.tab.id)) return false;
  const target = targetFor(model, placement);
  if (!target) return false;
  model.doAction(
    Actions.addNode(placement.tab, target.id, DockLocation.CENTER, target.index, placement.selected)
  );
  return true;
}

/** The pop-out's URL. `cfg` carries the tab's config (channels, settings) to the new window. */
export function popOutUrl(
  instanceId: string,
  panelType: string,
  layoutKey: string,
  config?: unknown
): string {
  const params = new URLSearchParams({ panel: instanceId, type: panelType, layout: layoutKey });
  if (config !== undefined) params.set("cfg", JSON.stringify(config));
  return `${globalThis.location.origin}${globalThis.location.pathname}?${params}`;
}

const CHANNELS: ReadonlySet<unknown> = new Set<ChannelNumber>([1, 2, 3, 4, 5, 6]);

function channelOf(value: unknown): ChannelNumber | null {
  return CHANNELS.has(value) ? (value as ChannelNumber) : null;
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entries = Object.entries(value).filter(([, v]) => typeof v === "string");
  return Object.fromEntries(entries) as Record<string, string>;
}

/** Reads a `cfg` URL parameter back; anything malformed is dropped, never trusted. */
export function parsePopOutConfig(raw: string | null): {
  outgoing: ChannelNumber | null;
  incoming: ChannelNumber | null;
  settings?: Record<string, string>;
} | null {
  if (!raw) return null;
  try {
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    return {
      outgoing: channelOf(cfg.outgoing),
      incoming: channelOf(cfg.incoming),
      settings: stringRecord(cfg.settings),
    };
  } catch {
    return null;
  }
}

export function openPanelWindow(url: string, instanceId: string): Window | null {
  return globalThis.open(url, `panel-${instanceId}`, "width=1200,height=700,resizable=yes");
}

/** Calls `onClosed` once the window has closed; polling is the only cross-window signal. */
export function watchWindowClose(w: Window, onClosed: () => void, intervalMs = 500): () => void {
  const timer = setInterval(() => {
    if (!w.closed) return;
    clearInterval(timer);
    onClosed();
  }, intervalMs);
  return () => clearInterval(timer);
}
