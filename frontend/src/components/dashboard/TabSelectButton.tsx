import type { TabNode } from "flexlayout-react";
import type { ReactNode } from "react";
import { TOOLBAR_ICONS } from "./layoutIcons.tsx";

/**
 * flexlayout's tab buttons are divs that cannot take focus, so keyboard
 * users cannot switch tabs (WCAG 2.1.1). This wraps the tab title in a real
 * button. Enter or Space fires a click, which bubbles to flexlayout's own
 * onClick and selects the tab, so no handler is needed here.
 */
export function TabSelectButton({ node, children }: { node: TabNode; children: ReactNode }) {
  return (
    <button
      type="button"
      data-testid="tab-select"
      aria-current={node.isSelected()}
      className="flex items-center gap-1 bg-transparent border-0 p-0 text-inherit font-inherit cursor-inherit rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
    >
      {children}
    </button>
  );
}

/**
 * flexlayout's per-tab close control is also a div. Its icon is rendered
 * as a real button so it can take focus; Enter or Space bubbles a click to
 * flexlayout's close handler.
 */
function TabCloseIcon(node: TabNode) {
  return (
    <button
      type="button"
      aria-label={`Close ${node.getName()}`}
      className="flex items-center justify-center w-full h-full bg-transparent border-0 p-0 text-inherit rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
        <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
      </svg>
    </button>
  );
}

export const LAYOUT_ICONS = { close: TabCloseIcon, ...TOOLBAR_ICONS };
