import { type ReactNode, useEffect } from "react";
import type { Workspace } from "./WorkspaceBar.tsx";

const MAIN_ID = "workspace-main";
const HEADING_ID = "workspace-heading";

/** The page title without a workspace name, as main.tsx set it. */
let baseTitle: string | null = null;

export function workspaceName(workspaces: readonly Workspace[], activeId: string): string {
  return workspaces.find((w) => w.id === activeId)?.name ?? "Untitled";
}

/**
 * The workspace as the page's main landmark (WCAG 1.3.1, 2.4.1), headed by its
 * name, which also leads the page title (2.4.2).
 */
export function WorkspaceMain({ name, children }: { name: string; children: ReactNode }) {
  useEffect(() => {
    baseTitle ??= document.title;
    document.title = `${name} workspace, ${baseTitle}`;
  }, [name]);
  useEffect(
    () => () => {
      if (baseTitle) document.title = baseTitle;
    },
    []
  );
  return (
    <main
      id={MAIN_ID}
      tabIndex={-1}
      aria-labelledby={HEADING_ID}
      className="flex flex-col flex-1 min-w-0 min-h-0 focus:outline-none"
    >
      <h1 id={HEADING_ID} className="sr-only">
        {name} workspace
      </h1>
      {children}
    </main>
  );
}

/** First stop for Tab: jumps past the header controls to the workspace (2.4.1). */
export function SkipToWorkspace() {
  return (
    <a
      href={`#${MAIN_ID}`}
      onClick={(e) => {
        e.preventDefault();
        document.getElementById(MAIN_ID)?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-primary focus:outline focus:outline-2 focus:outline-emerald-500"
    >
      Skip to workspace
    </a>
  );
}
