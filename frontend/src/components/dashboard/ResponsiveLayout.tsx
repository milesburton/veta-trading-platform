import { useNarrowViewport } from "@veta/frontend/hooks/useNarrowViewport.ts";
import {
  type Action,
  Actions,
  I18nLabel,
  type IJsonModel,
  type ILayoutProps,
  Layout,
  Model,
} from "flexlayout-react";
import { type ReactNode, useCallback, useMemo, useRef } from "react";
import { useDashboard } from "./DashboardContext.tsx";
import { layoutTabs, narrowLayoutJson } from "./narrowLayout.ts";

// Moving, splitting and resizing make no sense with one panel on screen.
const NARROW_ACTIONS = new Set([Actions.SELECT_TAB, Actions.SET_ACTIVE_TABSET]);

type RenderTabSet = NonNullable<ILayoutProps["onRenderTabSet"]>;

/** Tab ids in the model, to spot a panel added while the narrow view is open. */
const tabIds = (json: IJsonModel): Set<string> =>
  new Set(layoutTabs(json.layout as never).map((t) => t.id ?? ""));

function NarrowLayout(props: ILayoutProps) {
  const { model, onRenderTabSet } = props;
  const { removeTabById } = useDashboard();
  const selected = useRef<string | null>(null);
  const seen = useRef<Set<string> | null>(null);

  const narrowModel = useMemo(() => {
    const json = model.toJson() as IJsonModel;
    const ids = tabIds(json);
    const added = seen.current ? [...ids].filter((id) => !seen.current?.has(id)) : [];
    if (added.length > 0) selected.current = added[added.length - 1];
    seen.current = ids;
    return Model.fromJson(narrowLayoutJson(json, selected.current));
  }, [model]);

  const onAction = useCallback(
    (action: Action) => {
      if (action.type === Actions.SELECT_TAB) selected.current = action.data.tabNode as string;
      if (action.type === Actions.DELETE_TAB) removeTabById(action.data.node as string);
      return NARROW_ACTIONS.has(action.type) ? action : undefined;
    },
    [removeTabById]
  );

  // The arrange dialog moves panels between groups the narrow view does not show.
  const renderTabSet = useCallback<RenderTabSet>(
    (node, values) => {
      onRenderTabSet?.(node, values);
      const arrange = values.buttons.findIndex((b) => (b as { key?: string })?.key === "arrange");
      if (arrange >= 0) values.buttons.splice(arrange, 1);
    },
    [onRenderTabSet]
  );

  return (
    <div className="narrow-layout absolute inset-0" data-testid="narrow-layout">
      <Layout
        {...props}
        model={narrowModel}
        onAction={onAction}
        onModelChange={undefined}
        onRenderTabSet={renderTabSet}
        onExternalDrag={undefined}
      />
    </div>
  );
}

/**
 * The docking layout, or on a narrow viewport the same panels one at a time
 * at full width (WCAG 1.4.10 Reflow). The narrow view never writes back to
 * the saved layout, apart from closing a panel.
 */
/** flexlayout's control names, said in terms of panels (WCAG 2.4.6). */
const LAYOUT_LABELS: Partial<Record<I18nLabel, string>> = {
  [I18nLabel.Close_Tab]: "Close selected panel",
  [I18nLabel.Close_Tabset]: "Close panel group",
  [I18nLabel.Maximize]: "Maximise panel group",
  [I18nLabel.Restore]: "Restore panel group",
  [I18nLabel.Popout_Tab]: "Open selected panel in new window",
  [I18nLabel.Overflow_Menu_Tooltip]: "Hidden panels",
};

function layoutLabel(id: string): string | undefined {
  return LAYOUT_LABELS[id as I18nLabel];
}

export function ResponsiveLayout(props: ILayoutProps): ReactNode {
  const narrow = useNarrowViewport();
  const labelled = { i18nMapper: layoutLabel, ...props };
  return narrow ? <NarrowLayout {...labelled} /> : <Layout {...labelled} />;
}
