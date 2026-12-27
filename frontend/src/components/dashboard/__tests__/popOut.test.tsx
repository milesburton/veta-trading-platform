import { act, renderHook } from "@testing-library/react";
import {
  DashboardProvider,
  useDashboard,
} from "@veta/frontend/components/dashboard/DashboardContext";
import {
  capturePlacement,
  parsePopOutConfig,
  popOutUrl,
  restorePlacement,
} from "@veta/frontend/components/dashboard/popOut";
import type { IJsonModel, TabNode, TabSetNode } from "flexlayout-react";
import { Actions, Model } from "flexlayout-react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const tab = (id: string, extra: object = {}) => ({
  type: "tab",
  id,
  component: "market-ladder",
  config: { panelType: "market-ladder", ...extra },
});

function workspace(): Model {
  const json: IJsonModel = {
    global: {},
    layout: {
      type: "row",
      children: [
        {
          type: "tabset",
          id: "left",
          selected: 1,
          children: [
            tab("a"),
            tab("b", { outgoing: 2, settings: { ladderView: "tiles" } }),
            tab("c"),
          ],
        },
        { type: "tabset", id: "right", children: [tab("d")] },
      ],
    },
  };
  return Model.fromJson(json);
}

function placed(model: Model, id: string) {
  const placement = capturePlacement(model, id);
  if (!placement) throw new Error(`no placement for ${id}`);
  return placement;
}

const tabsIn = (model: Model, tabsetId: string) =>
  (model.getNodeById(tabsetId) as TabSetNode).getChildren().map((n) => n.getId());

describe("capturePlacement / restorePlacement", () => {
  it("puts a tab back in its tabset, position and selection with its config", () => {
    const model = workspace();
    const placement = placed(model, "b");
    expect(placement).toMatchObject({ tabsetId: "left", index: 1, selected: true });
    model.doAction(Actions.deleteTab("b"));
    expect(tabsIn(model, "left")).toEqual(["a", "c"]);

    expect(restorePlacement(model, placement)).toBe(true);
    expect(tabsIn(model, "left")).toEqual(["a", "b", "c"]);
    const restored = model.getNodeById("b") as TabNode;
    expect(restored.getConfig()).toEqual({
      panelType: "market-ladder",
      outgoing: 2,
      settings: { ladderView: "tiles" },
    });
    expect((model.getNodeById("left") as TabSetNode).getSelectedNode()?.getId()).toBe("b");
  });

  it("falls back to the first tabset when the original one is gone", () => {
    const model = workspace();
    const placement = placed(model, "d");
    model.doAction(Actions.deleteTab("d"));
    expect(model.getNodeById("right")).toBeUndefined();
    expect(restorePlacement(model, placement)).toBe(true);
    expect(tabsIn(model, "left")).toContain("d");
  });

  it("does nothing when the tab is already back", () => {
    const model = workspace();
    const placement = placed(model, "a");
    expect(restorePlacement(model, placement)).toBe(false);
  });

  it("captures nothing for an unknown id", () => {
    expect(capturePlacement(workspace(), "nope")).toBeNull();
  });
});

describe("pop-out config in the URL", () => {
  it("round-trips channels and settings and drops anything malformed", () => {
    const url = new URL(
      popOutUrl("b", "market-ladder", "", {
        outgoing: 2,
        incoming: 9,
        settings: { ladderView: "tiles", x: 1 },
      })
    );
    expect(parsePopOutConfig(url.searchParams.get("cfg"))).toEqual({
      outgoing: 2,
      incoming: null,
      settings: { ladderView: "tiles" },
    });
    expect(parsePopOutConfig("{not json")).toBeNull();
    expect(parsePopOutConfig(null)).toBeNull();
  });
});

describe("DashboardProvider.popOutTab", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup() {
    const model = workspace();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DashboardProvider model={model}>{children}</DashboardProvider>
    );
    return renderHook(() => useDashboard(), { wrapper });
  }

  it("removes the tab while its window is open and restores it when the window closes", () => {
    const win = { closed: false };
    const open = vi.spyOn(window, "open").mockReturnValue(win as Window);
    const onClosed = vi.fn();
    const { result } = setup();

    act(() => {
      expect(result.current.popOutTab("b", "market-ladder", onClosed)).toBe(true);
    });
    expect(open.mock.calls[0][0]).toContain("cfg=");
    expect(tabsIn(result.current.model, "left")).toEqual(["a", "c"]);

    win.closed = true;
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(tabsIn(result.current.model, "left")).toEqual(["a", "b", "c"]);
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("keeps the tab when the browser blocks the window", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const { result } = setup();
    act(() => {
      expect(result.current.popOutTab("b", "market-ladder")).toBe(false);
    });
    expect(tabsIn(result.current.model, "left")).toEqual(["a", "b", "c"]);
  });
});
