import { LAYOUT_TEMPLATES } from "@veta/frontend/components/dashboard/layoutModels";
import {
  PANEL_CHANNEL_CAPS,
  type PanelId,
} from "@veta/frontend/components/dashboard/panelRegistry";
import { describe, expect, it } from "vite-plus/test";

// Every preset workspace must be wired so a selection reaches the panels that use it.

interface Tab {
  readonly type: string;
  readonly component?: string;
  readonly config?: { incoming?: number; outgoing?: number };
  readonly children?: Tab[];
}

const tabs = (n: Tab): Tab[] => (n.type === "tab" ? [n] : (n.children ?? []).flatMap(tabs));

// Panels that show one order and broadcasters that send an order id.
const ORDER_PANELS = new Set(["executions", "order-progress", "decision-log", "algo-monitor"]);
const ORDER_SOURCES = new Set(["order-blotter", "child-orders"]);
// Broadcasters that send an instrument (the blotter sends the picked order's instrument).
const ASSET_SOURCES = new Set([
  "market-ladder",
  "market-heatmap",
  "research-radar",
  "order-blotter",
  "child-orders",
  "option-pricing",
]);

const wiring = LAYOUT_TEMPLATES.map((t) => {
  const panels = tabs(t.model.layout as Tab);
  const sends = new Map<number, string[]>();
  for (const p of panels) {
    const out = p.config?.outgoing;
    if (out !== undefined) sends.set(out, [...(sends.get(out) ?? []), p.component ?? "?"]);
  }
  return { id: t.id, panels, sends };
});

describe("preset workspace channel wiring", () => {
  it.each(wiring)("$id: every broadcast has a listener", ({ panels, sends }) => {
    const unheard = [...sends.keys()].filter(
      (ch) => !panels.some((p) => p.config?.incoming === ch)
    );
    expect(unheard).toEqual([]);
  });

  it.each(wiring)("$id: every listener has a broadcaster", ({ panels, sends }) => {
    const deaf = panels
      .filter((p) => p.config?.incoming !== undefined && !sends.has(p.config.incoming))
      .map((p) => p.component);
    expect(deaf).toEqual([]);
  });

  it.each(wiring)("$id: order panels follow an order source", ({ panels, sends }) => {
    const orderChannels = new Set(
      [...sends].filter(([, from]) => from.some((c) => ORDER_SOURCES.has(c))).map(([ch]) => ch)
    );
    if (orderChannels.size === 0) return;
    const unlinked = panels
      .filter((p) => ORDER_PANELS.has(p.component ?? ""))
      .filter((p) => !orderChannels.has(p.config?.incoming ?? -1))
      .map((p) => p.component);
    expect(unlinked).toEqual([]);
  });

  it.each(wiring)("$id: channels are only set on panels that support them", ({ panels }) => {
    const caps = (p: Tab) => PANEL_CHANNEL_CAPS[p.component as PanelId];
    const bad = panels
      .filter(
        (p) =>
          (p.config?.incoming !== undefined && !caps(p)?.in) ||
          (p.config?.outgoing !== undefined && !caps(p)?.out)
      )
      .map((p) => p.component);
    expect(bad).toEqual([]);
  });

  it.each(wiring)("$id: listeners that show an instrument hear one", ({ panels, sends }) => {
    const deaf = panels
      .filter((p) => p.config?.incoming !== undefined && !ORDER_PANELS.has(p.component ?? ""))
      .filter((p) => !(sends.get(p.config?.incoming ?? -1) ?? []).some((c) => ASSET_SOURCES.has(c)))
      .map((p) => p.component);
    expect(deaf).toEqual([]);
  });
});
