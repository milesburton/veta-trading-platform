import { act, renderHook } from "@testing-library/react";
import {
  DashboardProvider,
  useDashboard,
} from "@veta/frontend/components/dashboard/DashboardContext";
import type { TabChannelConfig } from "@veta/frontend/components/dashboard/panelRegistry";
import { ChannelContext } from "@veta/frontend/contexts/ChannelContext";
import { useTabSetting } from "@veta/frontend/hooks/useTabSetting";
import type { IJsonModel, TabNode } from "flexlayout-react";
import { Model } from "flexlayout-react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

function twoLadders(): Model {
  const tab = (id: string) => ({
    type: "tab",
    id,
    component: "market-ladder",
    config: { panelType: "market-ladder" } satisfies TabChannelConfig,
  });
  const json: IJsonModel = {
    global: {},
    layout: { type: "row", children: [{ type: "tabset", children: [tab("a"), tab("b")] }] },
  };
  return Model.fromJson(json);
}

function wrapperFor(model: Model, instanceId: string, settings?: Record<string, string>) {
  return ({ children }: { children: ReactNode }) => (
    <DashboardProvider model={model}>
      <ChannelContext.Provider
        value={{ instanceId, panelType: "market-ladder", outgoing: null, incoming: null, settings }}
      >
        {children}
      </ChannelContext.Provider>
    </DashboardProvider>
  );
}

const settingsOf = (model: Model, id: string) =>
  ((model.getNodeById(id) as TabNode).getConfig() as TabChannelConfig).settings;

describe("useTabSetting", () => {
  it("starts from the fallback, then the tab's saved value", () => {
    const model = twoLadders();
    const fresh = renderHook(() => useTabSetting<string>("ladderView", "auto"), {
      wrapper: wrapperFor(model, "a"),
    });
    expect(fresh.result.current[0]).toBe("auto");
    const saved = renderHook(() => useTabSetting<string>("ladderView", "auto"), {
      wrapper: wrapperFor(model, "a", { ladderView: "tiles" }),
    });
    expect(saved.result.current[0]).toBe("tiles");
  });

  it("saves the choice in that tab's config only, so two ladders can differ", () => {
    const model = twoLadders();
    const { result } = renderHook(
      () => [useTabSetting<string>("ladderView", "auto"), useDashboard()] as const,
      { wrapper: wrapperFor(model, "a") }
    );
    act(() => result.current[0][1]("tiles"));
    expect(result.current[0][0]).toBe("tiles");
    expect(settingsOf(model, "a")).toEqual({ ladderView: "tiles" });
    expect(settingsOf(model, "b")).toBeUndefined();
  });

  it("keeps a choice locally when the tab is not in this window's layout (pop-out)", () => {
    const model = twoLadders();
    const { result } = renderHook(() => useTabSetting<string>("ladderView", "auto"), {
      wrapper: wrapperFor(model, "popped", { ladderView: "list" }),
    });
    expect(result.current[0]).toBe("list");
    act(() => result.current[1]("tiles"));
    expect(result.current[0]).toBe("tiles");
  });
});
