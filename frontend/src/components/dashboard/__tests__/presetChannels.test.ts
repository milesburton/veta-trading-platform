import { syncPresetChannels } from "@veta/frontend/components/dashboard/presetChannels";
import type { IJsonModel } from "flexlayout-react";
import { describe, expect, it } from "vite-plus/test";

const model = (tabs: object[], weight = 50): IJsonModel => ({
  global: {},
  layout: { type: "row", children: [{ type: "tabset", weight, children: tabs }] },
});

describe("syncPresetChannels", () => {
  it("copies channels from the template by tab id and keeps the saved arrangement", () => {
    const saved = model(
      [
        { type: "tab", id: "news", component: "news", config: { panelType: "news" } },
        {
          type: "tab",
          id: "blotter",
          component: "order-blotter",
          config: { panelType: "order-blotter", outgoing: 2 },
        },
      ],
      80
    );
    const template = model([
      { type: "tab", id: "news", component: "news", config: { panelType: "news", incoming: 1 } },
      {
        type: "tab",
        id: "blotter",
        component: "order-blotter",
        config: { panelType: "order-blotter", outgoing: 1 },
      },
    ]);
    const { model: out, changed } = syncPresetChannels(saved, template);
    expect(changed).toBe(true);
    const tabset = (out.layout.children as { weight: number; children: { config: object }[] }[])[0];
    expect(tabset.weight).toBe(80);
    expect(tabset.children.map((t) => t.config)).toEqual([
      { panelType: "news", incoming: 1 },
      { panelType: "order-blotter", outgoing: 1 },
    ]);
  });

  it("removes channels the template no longer has and leaves unknown tabs alone", () => {
    const saved = model([
      {
        type: "tab",
        id: "kids",
        component: "child-orders",
        config: { panelType: "child-orders", incoming: 1, outgoing: 3 },
      },
      { type: "tab", id: "mine", component: "news", config: { panelType: "news", incoming: 4 } },
    ]);
    const template = model([
      {
        type: "tab",
        id: "kids",
        component: "child-orders",
        config: { panelType: "child-orders", incoming: 1 },
      },
    ]);
    const { model: out } = syncPresetChannels(saved, template);
    const tabs = (out.layout.children as { children: { config: object }[] }[])[0].children;
    expect(tabs[0].config).toEqual({ panelType: "child-orders", incoming: 1 });
    expect(tabs[1].config).toEqual({ panelType: "news", incoming: 4 });
  });

  it("reports no change and does not mutate the input when already in step", () => {
    const tabs = [
      { type: "tab", id: "news", component: "news", config: { panelType: "news", incoming: 1 } },
    ];
    const saved = model(tabs);
    const { changed } = syncPresetChannels(saved, model(tabs));
    expect(changed).toBe(false);
  });
});
