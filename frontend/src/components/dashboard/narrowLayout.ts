import type { IJsonModel, IJsonRowNode, IJsonTabNode, IJsonTabSetNode } from "flexlayout-react";

/** Id of the single tabset the narrow layout puts every panel in. */
export const NARROW_TABSET_ID = "narrow-tabset";

type LayoutChild = IJsonRowNode | IJsonTabSetNode | IJsonTabNode;

/** Every tab in the layout, in reading order (rows left to right, top to bottom). */
export function layoutTabs(node: LayoutChild | undefined): IJsonTabNode[] {
  if (!node) return [];
  if (node.type === "tab") return [node as IJsonTabNode];
  const children = ((node as { children?: LayoutChild[] }).children ?? []) as LayoutChild[];
  return children.flatMap(layoutTabs);
}

/** The tab each tabset shows, so the narrow view can open on what was in front. */
function selectedTabIds(node: LayoutChild | undefined): string[] {
  if (!node || node.type === "tab") return [];
  if (node.type === "tabset") {
    const ts = node as IJsonTabSetNode;
    const tab = ts.children?.[ts.selected ?? 0];
    return tab?.id ? [tab.id] : [];
  }
  return ((node as IJsonRowNode).children ?? []).flatMap((c) => selectedTabIds(c as LayoutChild));
}

/**
 * The saved layout as one full-width tabset (WCAG 1.4.10). Panels keep their
 * ids and config, so channels and state carry over. Dragging, splitting and
 * docking are off: on a narrow screen the arrange dialog has nowhere to put a
 * second column, and the saved layout must come back unchanged on a wide one.
 */
export function narrowLayoutJson(json: IJsonModel, selectedId: string | null): IJsonModel {
  const tabs = layoutTabs(json.layout as LayoutChild);
  const preferred = selectedId ?? selectedTabIds(json.layout as LayoutChild)[0] ?? null;
  const selected = Math.max(
    0,
    tabs.findIndex((t) => t.id === preferred)
  );
  return {
    global: {
      ...json.global,
      tabEnableDrag: false,
      tabSetEnableDrag: false,
      tabSetEnableDrop: false,
      tabSetEnableDivide: false,
      tabSetEnableMaximize: false,
      tabSetEnableSingleTabStretch: false,
      tabSetEnableTabWrap: true,
      enableEdgeDock: false,
    },
    borders: [],
    layout: {
      type: "row",
      children: [{ type: "tabset", id: NARROW_TABSET_ID, selected, children: tabs }],
    },
  };
}
