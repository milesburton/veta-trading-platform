import type { TradingStyle } from "@veta/frontend/store/authSlice.ts";
import type { IJsonModel } from "flexlayout-react";
import { LAYOUT_TEMPLATES } from "./layoutModels.ts";
import { canAccessPanel, type PanelId } from "./panelRegistry.ts";

// Every layout a user is given (presets, saved presets, templates) goes through here, so a
// panel the user cannot open is never placed in it.

interface JsonNode {
  readonly type?: string;
  readonly component?: string;
  selected?: number;
  children?: JsonNode[];
}

type CanOpen = (panelId: PanelId) => boolean;

// Before sign-in there is no role yet; filter nothing rather than seed empty layouts.
export const accessFor =
  (role?: string, tradingStyle?: TradingStyle): CanOpen =>
  (panelId) =>
    !role || canAccessPanel(panelId, role as Parameters<typeof canAccessPanel>[1], tradingStyle);

const isTab = (node: JsonNode) => node.type === "tab";

const panelIds = (node: JsonNode): PanelId[] =>
  isTab(node) ? [node.component as PanelId] : (node.children ?? []).flatMap(panelIds);

export const panelsIn = (model: IJsonModel): PanelId[] => [
  ...panelIds(model.layout as JsonNode),
  ...((model.borders ?? []) as JsonNode[]).flatMap(panelIds),
];

function prune(node: JsonNode, canOpen: CanOpen): JsonNode | null {
  if (isTab(node)) return canOpen(node.component as PanelId) ? node : null;
  const before = node.children ?? [];
  const children = before
    .map((child) => prune(child, canOpen))
    .filter((child): child is JsonNode => child !== null);
  if (children.length === 0 && before.length > 0) return null;
  return keepSelection({ ...node, children });
}

function keepSelection(node: JsonNode): JsonNode {
  const count = node.children?.length ?? 0;
  if (node.selected === undefined || node.selected < count) return node;
  return { ...node, selected: Math.max(0, count - 1) };
}

/** A copy of the model without the panels the user cannot open; empty tab sets are dropped. */
export function withoutBlockedPanels(model: IJsonModel, canOpen: CanOpen): IJsonModel {
  const root = model.layout as JsonNode;
  const layout = prune(root, canOpen) ?? { ...root, children: [] };
  const borders = (model.borders as JsonNode[] | undefined)?.map((border) => ({
    ...border,
    children: (border.children ?? []).filter((tab) => canOpen(tab.component as PanelId)),
  }));
  return { ...model, layout, ...(borders ? { borders } : {}) } as IJsonModel;
}

type Template = (typeof LAYOUT_TEMPLATES)[number];

function offeredTo(template: Template, role?: string, tradingStyle?: TradingStyle): boolean {
  if (template.adminOnly) return role === "admin";
  if (!template.styles) return true;
  return !!tradingStyle && template.styles.includes(tradingStyle);
}

// A template the user could open less than half of is not worth offering.
function mostlyOpen(template: Template, canOpen: CanOpen): boolean {
  const panels = panelsIn(template.model);
  const open = panels.filter(canOpen).length;
  return panels.length === 0 || open * 2 >= panels.length;
}

/** The templates this user is offered, each without the panels they cannot open. */
export function templatesFor(role?: string, tradingStyle?: TradingStyle): Template[] {
  const canOpen = accessFor(role, tradingStyle);
  return LAYOUT_TEMPLATES.filter(
    (template) => offeredTo(template, role, tradingStyle) && mostlyOpen(template, canOpen)
  ).map((template) => ({ ...template, model: withoutBlockedPanels(template.model, canOpen) }));
}
