/*
 * flexlayout's own toolbar icons, copied with aria-hidden added: the defaults
 * are unnamed SVGs that screen readers announce as images inside each button.
 */

const STYLE = { width: "1em", height: "1em", display: "flex", alignItems: "center" } as const;

function ToolbarIcon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" style={STYLE} viewBox="0 0 24 24" fill="var(--color-icon)">
      <path d="M0 0h24v24H0z" fill="none" />
      <path stroke="var(--color-icon)" d={d} />
    </svg>
  );
}

export const TOOLBAR_ICONS = {
  closeTabset: (
    <ToolbarIcon d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
  ),
  maximize: (
    <ToolbarIcon d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
  ),
  restore: (
    <ToolbarIcon d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
  ),
  more: <ToolbarIcon d="M7 10l5 5 5-5z" />,
};
