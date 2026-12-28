import {
  type Action,
  Actions,
  DockLocation,
  type Model,
  type Node,
  Orientation,
  type RowNode,
  type TabNode,
  type TabSetNode,
} from "flexlayout-react";

/**
 * Button-driven equivalents of the docking layout's drag gestures
 * (WCAG 2.5.7): moving a tab and resizing a panel. Each returns the
 * flexlayout action to run, or null when the move is not possible.
 */

export type Axis = "width" | "height";
export type Edge = "left" | "right" | "top" | "bottom";

/** Share of the row a single Wider/Narrower step adds or removes. */
export const RESIZE_STEP = 0.1;
const MIN_SHARE = 0.05;

const EDGE_LOCATIONS: Record<Edge, DockLocation> = {
  left: DockLocation.LEFT,
  right: DockLocation.RIGHT,
  top: DockLocation.TOP,
  bottom: DockLocation.BOTTOM,
};

function windowTabsets(model: Model, windowId: string): TabSetNode[] {
  const found: TabSetNode[] = [];
  model.visitWindowNodes(windowId, (node) => {
    if (node.getType() === "tabset") found.push(node as TabSetNode);
  });
  return found;
}

/** Move the tab to the end of the previous (-1) or next (+1) tab group. */
export function moveToNeighbourGroup(model: Model, tab: TabNode, delta: -1 | 1): Action | null {
  const groups = windowTabsets(model, tab.getWindowId());
  const index = groups.indexOf(tab.getParent() as TabSetNode);
  const target = index === -1 ? undefined : groups[index + delta];
  return target
    ? Actions.moveNode(tab.getId(), target.getId(), DockLocation.CENTER, -1, true)
    : null;
}

/** Move the tab one place earlier (-1) or later (+1) in its own group. */
export function moveWithinGroup(tab: TabNode, delta: -1 | 1): Action | null {
  const group = tab.getParent();
  const siblings = group?.getChildren() ?? [];
  const to = siblings.indexOf(tab) + delta;
  if (!group || to < 0 || to >= siblings.length) return null;
  // flexlayout counts the drop index before taking the tab out, so a later slot is one further on.
  const index = Math.max(to, to + delta);
  return Actions.moveNode(tab.getId(), group.getId(), DockLocation.CENTER, index, true);
}

/** Dock the tab in a new group along one edge of the workspace. */
export function dockAtEdge(model: Model, tab: TabNode, edge: Edge): Action {
  const root = model.getRoot(tab.getWindowId());
  return Actions.moveNode(tab.getId(), root.getId(), EDGE_LOCATIONS[edge], -1, true);
}

function sizesAlong(row: Node, axis: Axis): boolean {
  const horizontal = row.getOrientation() === Orientation.HORZ;
  return row.getType() === "row" && horizontal === (axis === "width");
}

function findSizingRow(child: Node, axis: Axis): { row: Node; child: Node } | null {
  const row = child.getParent();
  if (!row) return null;
  return sizesAlong(row, axis) ? { row, child } : findSizingRow(row, axis);
}

/** The row that sets `node`'s size on `axis`, and its child on the way down to `node`. */
function sizingRow(node: Node, axis: Axis): { row: Node; child: Node } | null {
  const found = findSizingRow(node, axis);
  return found && found.row.getChildren().length > 1 ? found : null;
}

function shares(row: Node): number[] {
  const weights = row.getChildren().map((c) => (c as RowNode | TabSetNode).getWeight());
  const total = weights.reduce((sum, w) => sum + w, 0);
  return weights.map((w) => w / total);
}

/**
 * Child weights after growing `index` by `delta` of the row (a negative
 * delta shrinks it). The others give up or take space in proportion, and
 * no child drops below a 5% share.
 */
export function resizedWeights(weights: number[], index: number, delta: number): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  const current = weights.map((w) => w / total);
  const max = 1 - MIN_SHARE * (weights.length - 1);
  const target = Math.min(max, Math.max(MIN_SHARE, current[index] + delta));
  const scale = (1 - target) / (1 - current[index]);
  return current.map((s, i) => (i === index ? target : s * scale) * 100);
}

/** Resize the group holding `node` on `axis` by `delta` of its row. */
export function resizeGroup(node: Node, axis: Axis, delta: number): Action | null {
  const found = sizingRow(node, axis);
  if (!found) return null;
  const weights = found.row.getChildren().map((c) => (c as RowNode | TabSetNode).getWeight());
  const index = found.row.getChildren().indexOf(found.child);
  return Actions.adjustWeights(found.row.getId(), resizedWeights(weights, index, delta));
}

/** The group's share of its row on `axis`, as a whole percentage; 100 when it fills the axis. */
export function groupShare(node: Node, axis: Axis): number {
  const found = sizingRow(node, axis);
  if (!found) return 100;
  const index = found.row.getChildren().indexOf(found.child);
  return Math.round(shares(found.row)[index] * 100);
}
