import type { IJsonModel } from "flexlayout-react";
import { describe, expect, it } from "vite-plus/test";
import { AUTH_ROLES } from "../../../auth/rbac.ts";
import type { TradingStyle } from "../../../store/authSlice.ts";
import { reconcilePresetWorkspaces, seedWorkspaces } from "../../WorkspaceBar.tsx";
import { accessFor, panelsIn, templatesFor, withoutBlockedPanels } from "../layoutAccess.ts";
import type { PanelId } from "../panelRegistry.ts";

const STYLES: TradingStyle[] = [
  "high_touch",
  "low_touch",
  "fi_voice",
  "fx_electronic",
  "commodities_voice",
  "derivatives_high_touch",
  "derivatives_low_touch",
  "oversight",
];

const USERS: [string, TradingStyle | undefined][] = [
  ...AUTH_ROLES.filter((role) => role !== "trader").map(
    (role) => [role, undefined] as [string, undefined]
  ),
  ...STYLES.map((style) => ["trader", style] as [string, TradingStyle]),
];

const tab = (component: string) => ({ type: "tab", component, name: component });

const model = (layout: unknown, borders?: unknown[]): IJsonModel =>
  ({ global: {}, layout, ...(borders ? { borders } : {}) }) as IJsonModel;

describe("withoutBlockedPanels", () => {
  const onlyNews = (id: PanelId) => id === "news";

  it("drops blocked tabs and tab sets left empty, and keeps the selection in range", () => {
    const before = model({
      type: "row",
      children: [
        { type: "tabset", selected: 1, children: [tab("news"), tab("price-fan")] },
        { type: "tabset", children: [tab("vol-profile")] },
      ],
    });
    const after = withoutBlockedPanels(before, onlyNews);
    expect(panelsIn(after)).toEqual(["news"]);
    const row = after.layout as { children: { selected?: number }[] };
    expect(row.children).toHaveLength(1);
    expect(row.children[0].selected).toBe(0);
    expect(panelsIn(before)).toEqual(["news", "price-fan", "vol-profile"]);
  });

  it("leaves an empty root row when nothing can be opened, and filters borders", () => {
    const after = withoutBlockedPanels(
      model({ type: "row", children: [{ type: "tabset", children: [tab("admin")] }] }, [
        { type: "border", location: "bottom", children: [tab("news"), tab("admin")] },
      ]),
      onlyNews
    );
    expect(after.layout).toMatchObject({ type: "row", children: [] });
    expect(panelsIn(after)).toEqual(["news"]);
  });

  it("filters nothing before sign-in", () => {
    expect(accessFor(undefined)("admin")).toBe(true);
  });
});

describe("layouts for each user", () => {
  it.each(USERS)("%s %s presets hold only panels the user can open", (role, style) => {
    const canOpen = accessFor(role, style);
    const { layouts } = seedWorkspaces(role, style);
    const blocked = Object.values(layouts).flatMap((m) => panelsIn(m).filter((id) => !canOpen(id)));
    expect(blocked).toEqual([]);
  });

  it.each(USERS)("%s %s templates hold only panels the user can open", (role, style) => {
    const canOpen = accessFor(role, style);
    const blocked = templatesFor(role, style).flatMap((t) =>
      panelsIn(t.model).filter((id) => !canOpen(id))
    );
    expect(blocked).toEqual([]);
  });

  it.each(USERS)("%s %s presets keep a broadcaster for every listening channel", (role, style) => {
    type Tab = {
      type?: string;
      config?: { incoming?: number; outgoing?: number };
      children?: Tab[];
    };
    const tabs = (n: Tab): Tab[] => (n.type === "tab" ? [n] : (n.children ?? []).flatMap(tabs));
    const orphans = Object.entries(seedWorkspaces(role, style).layouts).flatMap(([id, m]) => {
      const all = tabs(m.layout as Tab);
      const out = new Set(all.map((t) => t.config?.outgoing).filter((c) => c !== undefined));
      return all
        .map((t) => t.config?.incoming)
        .filter((c) => c !== undefined && !out.has(c))
        .map((c) => `${id}:${c}`);
    });
    expect(orphans).toEqual([]);
  });

  it("offers admin templates to admins only and desk templates to their desk", () => {
    const ids = (role: string, style?: TradingStyle) => templatesFor(role, style).map((t) => t.id);
    expect(ids("admin")).toContain("admin-observability");
    expect(ids("trader", "high_touch")).not.toContain("admin-observability");
    expect(ids("oncall")).not.toContain("noc");
    expect(ids("trader", "fi_voice")).not.toContain("options");
    expect(ids("trader", "fi_voice")).toContain("fi-research");
  });

  it("hides templates the user could open less than half of", () => {
    expect(templatesFor("viewer").map((t) => t.id)).not.toContain("algo-pipeline");
    expect(templatesFor("external-client").map((t) => t.id)).not.toContain("observability");
  });

  it("drops blocked panels from a saved preset once", () => {
    const { workspaces } = seedWorkspaces("trader", "fi_voice");
    const saved = workspaces.map(({ channelWiring: _v, ...w }) => w);
    const stale = {
      "ws-fi-trading": model({
        type: "row",
        children: [{ type: "tabset", children: [tab("yield-curve"), tab("vol-profile")] }],
      }),
    };
    const out = reconcilePresetWorkspaces(saved, stale, "trader", "fi_voice");
    expect(panelsIn(out.layouts["ws-fi-trading"])).toEqual(["yield-curve"]);
    expect(out.rewired).toContain("FI Trading");
  });
});
