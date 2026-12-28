import { type IJsonModel, Model, type Node, type TabNode } from "flexlayout-react";
import { describe, expect, it } from "vitest";
import {
  dockAtEdge,
  groupShare,
  moveToNeighbourGroup,
  moveWithinGroup,
  RESIZE_STEP,
  resizedWeights,
  resizeGroup,
} from "../layoutArrange.ts";

function tab(id: string) {
  return { type: "tab", id, name: id, component: id };
}

// Root row (left to right): group A [a1, a2] | column of group B [b1] over group C [c1].
function makeModel(): Model {
  const json: IJsonModel = {
    global: {},
    layout: {
      type: "row",
      children: [
        { type: "tabset", id: "A", weight: 50, children: [tab("a1"), tab("a2")] },
        {
          type: "row",
          id: "col",
          weight: 50,
          children: [
            { type: "tabset", id: "B", weight: 50, children: [tab("b1")] },
            { type: "tabset", id: "C", weight: 50, children: [tab("c1")] },
          ],
        },
      ],
    },
  };
  return Model.fromJson(json);
}

function node(model: Model, id: string): Node {
  const found = model.getNodeById(id);
  if (!found) throw new Error(`no node ${id}`);
  return found;
}

function tabIds(model: Model, groupId: string): string[] {
  return node(model, groupId)
    .getChildren()
    .map((c) => c.getId());
}

function run(model: Model, action: ReturnType<typeof resizeGroup>) {
  if (!action) throw new Error("expected an action");
  model.doAction(action);
}

describe("resizedWeights", () => {
  it("grows one child and shrinks the rest in proportion", () => {
    const next = resizedWeights([50, 25, 25], 0, 0.1);
    expect(next.map((w) => Math.round(w))).toEqual([60, 20, 20]);
  });

  it("never lets a child drop below a 5% share", () => {
    expect(resizedWeights([50, 50], 0, -0.9)[0]).toBeCloseTo(5);
    expect(resizedWeights([50, 50], 0, 0.9)[0]).toBeCloseTo(95);
  });
});

describe("resizeGroup", () => {
  it("widens a group in the root row", () => {
    const model = makeModel();
    run(model, resizeGroup(node(model, "A"), "width", RESIZE_STEP));
    expect(groupShare(node(model, "A"), "width")).toBe(60);
    expect(groupShare(node(model, "B"), "width")).toBe(40);
  });

  it("makes a stacked group taller inside its column", () => {
    const model = makeModel();
    run(model, resizeGroup(node(model, "B"), "height", RESIZE_STEP));
    expect(groupShare(node(model, "B"), "height")).toBe(60);
    expect(groupShare(node(model, "C"), "height")).toBe(40);
  });

  it("has nothing to do when the group already fills that axis", () => {
    const model = makeModel();
    expect(resizeGroup(node(model, "A"), "height", RESIZE_STEP)).toBeNull();
    expect(groupShare(node(model, "A"), "height")).toBe(100);
  });
});

describe("moving tabs", () => {
  it("moves a tab later and earlier within its group", () => {
    const model = makeModel();
    const a1 = node(model, "a1") as TabNode;
    expect(moveWithinGroup(a1, -1)).toBeNull();
    run(model, moveWithinGroup(a1, 1));
    expect(tabIds(model, "A")).toEqual(["a2", "a1"]);
    run(model, moveWithinGroup(node(model, "a1") as TabNode, -1));
    expect(tabIds(model, "A")).toEqual(["a1", "a2"]);
  });

  it("moves a tab into the next and previous group", () => {
    const model = makeModel();
    run(model, moveToNeighbourGroup(model, node(model, "a2") as TabNode, 1));
    expect(tabIds(model, "B")).toEqual(["b1", "a2"]);
    run(model, moveToNeighbourGroup(model, node(model, "a2") as TabNode, -1));
    expect(tabIds(model, "A")).toEqual(["a1", "a2"]);
    expect(moveToNeighbourGroup(model, node(model, "a1") as TabNode, -1)).toBeNull();
  });

  it("docks a tab in a new group on an edge of the workspace", () => {
    const model = makeModel();
    model.doAction(dockAtEdge(model, node(model, "a2") as TabNode, "right"));
    const root = model.getRoot();
    const last = root.getChildren().at(-1);
    expect(last?.getChildren().map((c) => c.getId())).toEqual(["a2"]);
    expect(tabIds(model, "A")).toEqual(["a1"]);
  });
});
