import type { IJsonModel, IJsonTabNode, TabNode } from "flexlayout-react";
import { Actions, DockLocation, Model } from "flexlayout-react";
import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { makeClearModel, makeDefaultModel } from "./layoutModels.ts";
import type { LayoutItem, TabChannelConfig } from "./layoutUtils.ts";
import { DEFAULT_LAYOUT, modelToLayoutItems } from "./layoutUtils.ts";
import type { PanelId } from "./panelRegistry.ts";
import { PANEL_TITLES, SINGLETON_PANELS } from "./panelRegistry.ts";
import {
  capturePlacement,
  openPanelWindow,
  popOutUrl,
  restorePlacement,
  type TabPlacement,
  watchWindowClose,
} from "./popOut.ts";

export interface DashboardContextValue {
  layout: LayoutItem[];
  setLayout: (next: LayoutItem[] | ((prev: LayoutItem[]) => LayoutItem[])) => void;
  activePanelIds: Set<PanelId>;
  addPanel: (id: PanelId) => void;
  removePanel: (id: PanelId) => void;
  /** Remove a tab by its FlexLayout instance ID (not panel type). Used for popout. */
  removeTabById: (instanceId: string) => void;
  /** Open a tab in its own window; it returns to its old place when that window closes. */
  popOutTab: (instanceId: string, panelType: string, onClosed?: () => void) => boolean;
  resetLayout: (templateModel?: IJsonModel) => void;
  storageKey: string;
  model: Model;
  setModel: (m: Model) => void;
}

export const DashboardContext = createContext<DashboardContextValue>({
  layout: DEFAULT_LAYOUT,
  setLayout: () => {},
  activePanelIds: new Set(),
  addPanel: () => {},
  removePanel: () => {},
  removeTabById: () => {},
  popOutTab: () => false,
  resetLayout: () => {},
  storageKey: "",
  model: Model.fromJson(makeDefaultModel()),
  setModel: () => {},
});

export function useDashboard() {
  return useContext(DashboardContext);
}

interface DashboardProviderProps {
  children: ReactNode;
  /** Pre-loaded Model instance. When omitted falls back to initialModel or a blank canvas. */
  model?: Model;
  /** Called whenever the layout changes (for server persistence). */
  onModelChange?: (m: Model) => void;
  /** @deprecated, only used by unit tests that cannot pass a Model instance. */
  initialModel?: IJsonModel;
  /** @deprecated, no longer used; kept to avoid breaking existing call sites. */
  storageKey?: string;
}

export function DashboardProvider({
  children,
  model: modelProp,
  onModelChange,
  initialModel,
}: DashboardProviderProps) {
  const [model, setModelState] = useState<Model>(
    () => modelProp ?? Model.fromJson(initialModel ?? makeClearModel())
  );
  const [layout, setLayoutState] = useState<LayoutItem[]>(() => modelToLayoutItems(model));

  const activePanelIds = useMemo(() => new Set(layout.map((l) => l.panelType)), [layout]);

  const setModel = useCallback(
    (m: Model) => {
      setModelState(m);
      setLayoutState(modelToLayoutItems(m));
      onModelChange?.(m);
    },
    [onModelChange]
  );

  const setLayout = useCallback(
    (_next: LayoutItem[] | ((prev: LayoutItem[]) => LayoutItem[])) => {},
    []
  );

  const addPanel = useCallback(
    (panelType: PanelId) => {
      setModelState((prev) => {
        if (
          SINGLETON_PANELS.has(panelType) &&
          modelToLayoutItems(prev).some((l) => l.panelType === panelType)
        ) {
          return prev;
        }

        const newTab: IJsonTabNode = {
          type: "tab",
          id: `${panelType}-${Date.now()}`,
          name: PANEL_TITLES[panelType],
          component: panelType,
          config: { panelType } satisfies TabChannelConfig,
        };

        let targetId: string | undefined;
        prev.visitNodes((node) => {
          if (!targetId && node.getType() === "tabset") {
            targetId = node.getId();
          }
        });
        if (!targetId) return prev;

        const next = Model.fromJson(prev.toJson() as IJsonModel);
        next.doAction(Actions.addNode(newTab, targetId, DockLocation.CENTER, -1));
        setLayoutState(modelToLayoutItems(next));
        onModelChange?.(next);
        return next;
      });
    },
    [onModelChange]
  );

  const removePanel = useCallback(
    (panelType: PanelId) => {
      setModelState((prev) => {
        let tabId: string | undefined;
        prev.visitNodes((node) => {
          if (!tabId && node.getType() === "tab") {
            const cfg = (node as TabNode).getConfig() as TabChannelConfig | undefined;
            if (cfg?.panelType === panelType) tabId = node.getId();
          }
        });
        if (!tabId) return prev;

        const next = Model.fromJson(prev.toJson() as IJsonModel);
        next.doAction(Actions.deleteTab(tabId));
        setLayoutState(modelToLayoutItems(next));
        onModelChange?.(next);
        return next;
      });
    },
    [onModelChange]
  );

  const removeTabById = useCallback(
    (instanceId: string) => {
      setModelState((prev) => {
        const next = Model.fromJson(prev.toJson() as IJsonModel);
        next.doAction(Actions.deleteTab(instanceId));
        setLayoutState(modelToLayoutItems(next));
        onModelChange?.(next);
        return next;
      });
    },
    [onModelChange]
  );

  const restoreTab = useCallback(
    (placement: TabPlacement) => {
      setModelState((prev) => {
        const next = Model.fromJson(prev.toJson() as IJsonModel);
        if (!restorePlacement(next, placement)) return prev;
        setLayoutState(modelToLayoutItems(next));
        onModelChange?.(next);
        return next;
      });
    },
    [onModelChange]
  );

  const popOutTab = useCallback(
    (instanceId: string, panelType: string, onClosed?: () => void) => {
      const placement = capturePlacement(model, instanceId);
      const url = popOutUrl(instanceId, panelType, "", placement?.tab.config);
      const w = openPanelWindow(url, instanceId);
      if (!w) return false;
      removeTabById(instanceId);
      watchWindowClose(w, () => {
        if (placement) restoreTab(placement);
        onClosed?.();
      });
      return true;
    },
    [model, removeTabById, restoreTab]
  );

  const resetLayout = useCallback(
    (templateModel?: IJsonModel) => {
      const next = Model.fromJson(templateModel ?? makeDefaultModel());
      setModelState(next);
      setLayoutState(modelToLayoutItems(next));
      onModelChange?.(next);
    },
    [onModelChange]
  );

  const contextValue = useMemo(
    () => ({
      layout,
      setLayout,
      activePanelIds,
      addPanel,
      removePanel,
      removeTabById,
      popOutTab,
      resetLayout,
      storageKey: "",
      model,
      setModel,
    }),
    [
      layout,
      setLayout,
      activePanelIds,
      addPanel,
      removePanel,
      removeTabById,
      popOutTab,
      resetLayout,
      model,
      setModel,
    ]
  );

  return <DashboardContext.Provider value={contextValue}>{children}</DashboardContext.Provider>;
}
