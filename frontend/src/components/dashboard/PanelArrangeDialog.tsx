import { signal } from "@preact/signals-react";
import { type Action, type IJsonModel, Model, type TabNode } from "flexlayout-react";
import { ModalFocusScope } from "../ModalFocusScope.tsx";
import { useDashboard } from "./DashboardContext.tsx";
import {
  type Axis,
  dockAtEdge,
  type Edge,
  groupShare,
  moveToNeighbourGroup,
  moveWithinGroup,
  RESIZE_STEP,
  resizeGroup,
} from "./layoutArrange.ts";

/** Id of the tab whose arrange dialog is open, if any. */
const arrangeTabId = signal<string | null>(null);

function closeArrange() {
  arrangeTabId.value = null;
}

/** Tabset toolbar button: the click-only way to move or resize a panel (WCAG 2.5.7). */
export function ArrangePanelButton({ tabId }: { tabId: string }) {
  return (
    <button
      type="button"
      data-testid="arrange-panel-btn"
      title="Move or resize panel"
      aria-label="Move or resize panel"
      aria-haspopup="dialog"
      onClick={() => {
        arrangeTabId.value = tabId;
      }}
      className="flex items-center justify-center w-6 h-6 text-muted hover:text-secondary transition-colors"
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
        <path d="M8 0 5.5 2.5h1.75v4.75H2.5V5.5L0 8l2.5 2.5V8.75h4.75v4.75H5.5L8 16l2.5-2.5H8.75V8.75h4.75v1.75L16 8l-2.5-2.5v1.75H8.75V2.5h1.75L8 0Z" />
      </svg>
    </button>
  );
}

interface Choice {
  label: string;
  testId: string;
  action: Action | null;
}

function ChoiceButtons({
  choices,
  disabled,
  onRun,
}: {
  choices: Choice[];
  disabled: boolean;
  onRun: (action: Action) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {choices.map((c) => (
        <button
          key={c.testId}
          type="button"
          data-testid={c.testId}
          disabled={disabled || c.action === null}
          onClick={() => c.action && onRun(c.action)}
          className="min-h-6 px-2 py-1 rounded border border-divider bg-panel text-xs text-secondary hover:bg-divider disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

const EDGES: Edge[] = ["left", "right", "top", "bottom"];

function moveChoices(model: Model, tab: TabNode): Choice[] {
  return [
    { label: "Earlier in group", testId: "arrange-earlier", action: moveWithinGroup(tab, -1) },
    { label: "Later in group", testId: "arrange-later", action: moveWithinGroup(tab, 1) },
    {
      label: "Previous group",
      testId: "arrange-prev-group",
      action: moveToNeighbourGroup(model, tab, -1),
    },
    {
      label: "Next group",
      testId: "arrange-next-group",
      action: moveToNeighbourGroup(model, tab, 1),
    },
    ...EDGES.map((edge) => ({
      label: `Dock ${edge}`,
      testId: `arrange-dock-${edge}`,
      action: dockAtEdge(model, tab, edge),
    })),
  ];
}

function sizeChoices(tab: TabNode): Choice[] {
  const group = tab.getParent() ?? tab;
  const step = (axis: Axis, sign: 1 | -1) => resizeGroup(group, axis, sign * RESIZE_STEP);
  return [
    { label: "Wider", testId: "arrange-wider", action: step("width", 1) },
    { label: "Narrower", testId: "arrange-narrower", action: step("width", -1) },
    { label: "Taller", testId: "arrange-taller", action: step("height", 1) },
    { label: "Shorter", testId: "arrange-shorter", action: step("height", -1) },
  ];
}

function ArrangeDialog({
  model,
  tab,
  onRun,
}: {
  model: Model;
  tab: TabNode;
  onRun: (a: Action) => void;
}) {
  const group = tab.getParent() ?? tab;
  const pinned = !tab.isEnableDrag();
  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeArrange();
      }}
    >
      <ModalFocusScope
        onEscape={closeArrange}
        role="dialog"
        aria-modal="true"
        aria-labelledby="arrange-panel-title"
        data-testid="arrange-panel-dialog"
        className="bg-surface border border-divider rounded-lg shadow-2xl w-full max-w-xs mx-4 p-4 flex flex-col gap-3"
      >
        <p id="arrange-panel-title" className="text-sm font-semibold text-secondary">
          Arrange &ldquo;{tab.getName()}&rdquo;
        </p>
        <section aria-labelledby="arrange-move-heading" className="flex flex-col gap-1.5">
          <h3 id="arrange-move-heading" className="text-[10px] uppercase tracking-wider text-muted">
            Move
          </h3>
          {pinned && <p className="text-xs text-muted">Pinned panels cannot be moved.</p>}
          <ChoiceButtons choices={moveChoices(model, tab)} disabled={pinned} onRun={onRun} />
        </section>
        <section aria-labelledby="arrange-size-heading" className="flex flex-col gap-1.5">
          <h3 id="arrange-size-heading" className="text-[10px] uppercase tracking-wider text-muted">
            Size
          </h3>
          <p className="text-xs text-label" aria-live="polite" data-testid="arrange-size-readout">
            Width {groupShare(group, "width")}%, height {groupShare(group, "height")}% of the space
            it shares
          </p>
          <ChoiceButtons choices={sizeChoices(tab)} disabled={false} onRun={onRun} />
        </section>
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="arrange-done"
            onClick={closeArrange}
            className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs transition-colors"
          >
            Done
          </button>
        </div>
      </ModalFocusScope>
    </div>
  );
}

/** Renders the arrange dialog for whichever tab asked for it. */
export function PanelArrangeHost() {
  const { model, setModel } = useDashboard();
  const tab = arrangeTabId.value ? model.getNodeById(arrangeTabId.value) : undefined;
  if (tab?.getType() !== "tab") return null;

  function run(action: Action) {
    model.doAction(action);
    setModel(Model.fromJson(model.toJson() as IJsonModel));
  }

  return <ArrangeDialog model={model} tab={tab as TabNode} onRun={run} />;
}
