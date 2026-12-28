import type { IJsonModel } from "flexlayout-react";
import { describe, expect, it } from "vitest";
import { layoutTabs, NARROW_TABSET_ID, narrowLayoutJson } from "../narrowLayout.ts";

const tab = (id: string) => ({ type: "tab" as const, id, name: id, component: id });

const saved: IJsonModel = {
  global: { tabEnableClose: true },
  borders: [{ type: "border", location: "bottom", children: [tab("border-tab")] }],
  layout: {
    type: "row",
    children: [
      { type: "tabset", selected: 1, children: [tab("a"), tab("b")] },
      {
        type: "row",
        children: [
          { type: "tabset", children: [tab("c")] },
          { type: "tabset", children: [tab("d"), tab("e")] },
        ],
      },
    ],
  },
};

describe("narrowLayout", () => {
  it("lists every tab in reading order", () => {
    expect(layoutTabs(saved.layout as never).map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("puts every panel in one tabset without dragging or docking", () => {
    const json = narrowLayoutJson(saved, null);
    const ts = (json.layout.children ?? [])[0] as { id: string; children: { id: string }[] };
    expect(json.layout.children).toHaveLength(1);
    expect(ts.id).toBe(NARROW_TABSET_ID);
    expect(ts.children.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(json.borders).toEqual([]);
    expect(json.global).toMatchObject({
      tabEnableClose: true,
      tabEnableDrag: false,
      tabSetEnableDivide: false,
      tabSetEnableMaximize: false,
      tabSetEnableTabWrap: true,
      enableEdgeDock: false,
    });
  });

  it("opens on the first tabset's front panel, or the one asked for", () => {
    const selected = (id: string | null) =>
      ((narrowLayoutJson(saved, id).layout.children ?? [])[0] as { selected: number }).selected;
    expect(selected(null)).toBe(1);
    expect(selected("d")).toBe(3);
    expect(selected("gone")).toBe(0);
  });

  it("copes with an empty layout", () => {
    const json = narrowLayoutJson({ global: {}, layout: { type: "row", children: [] } }, null);
    expect(((json.layout.children ?? [])[0] as { children: unknown[] }).children).toEqual([]);
  });
});
