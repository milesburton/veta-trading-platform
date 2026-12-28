import type { UnknownAction } from "@reduxjs/toolkit";
import { ModalFocusScope } from "@veta/frontend/components/ModalFocusScope.tsx";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { saveUiPrefs, setSingleKeyShortcuts } from "@veta/frontend/store/uiSlice.ts";

const SINGLE_KEY = [
  { key: "F / N", desc: "Open order ticket" },
  { key: "B", desc: "Set side to BUY" },
  { key: "S", desc: "Set side to SELL" },
  { key: "?", desc: "Toggle this list" },
];

const ALWAYS = [
  { key: "Alt+T", desc: "Cycle strategy" },
  { key: "Ctrl+Enter", desc: "Submit order" },
  { key: "Ctrl+/", desc: "Toggle this list" },
  { key: "Escape", desc: "Close / clear" },
];

function ShortcutRows({ rows, muted }: { rows: typeof ALWAYS; muted?: boolean }) {
  return (
    <>
      {rows.map((s) => (
        <tr key={s.key} className={`border-b border-panel/60 ${muted ? "opacity-50" : ""}`}>
          <td className="py-1.5 pr-4">
            <kbd className="px-1.5 py-0.5 bg-panel border border-subtle rounded text-secondary font-mono">
              {s.key}
            </kbd>
          </td>
          <td className="py-1.5 text-label">{s.desc}</td>
        </tr>
      ))}
    </>
  );
}

/**
 * Keyboard shortcut list. Single-character shortcuts can be turned off
 * here (WCAG 2.1.4); the choice is saved with the other UI preferences.
 */
export function ShortcutOverlay({ onClose }: { onClose: () => void }) {
  const dispatch = useAppDispatch();
  const singleKey = useAppSelector((s) => s.ui.singleKeyShortcuts);
  const toggleSingleKey = () => {
    dispatch(setSingleKeyShortcuts(!singleKey));
    dispatch(saveUiPrefs() as unknown as UnknownAction);
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close shortcuts overlay"
        tabIndex={-1}
        className="fixed inset-0 z-40 bg-black/60 cursor-default"
        onClick={onClose}
      />
      <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
        <ModalFocusScope
          onEscape={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-title"
          data-testid="shortcuts-overlay"
          className="bg-surface border border-divider rounded-lg shadow-2xl p-6 w-80 pointer-events-auto"
        >
          <div className="flex items-center justify-between mb-4">
            <span
              id="shortcuts-title"
              className="text-sm font-semibold text-secondary uppercase tracking-wider"
            >
              Keyboard Shortcuts
            </span>
            <button
              type="button"
              onClick={onClose}
              title="Close shortcuts overlay (Escape)"
              aria-label="Close keyboard shortcuts overlay"
              className="text-muted hover:text-default text-lg leading-none min-w-6 min-h-6"
            >
              ×
            </button>
          </div>
          <label className="flex items-center justify-between gap-3 mb-3 text-xs text-label">
            <span>Single-key shortcuts</span>
            <input
              type="checkbox"
              role="switch"
              data-testid="single-key-shortcuts-toggle"
              checked={singleKey}
              aria-checked={singleKey}
              onChange={toggleSingleKey}
              className="w-4 h-4"
            />
          </label>
          <table className="w-full text-xs">
            <tbody>
              <ShortcutRows rows={SINGLE_KEY} muted={!singleKey} />
              <ShortcutRows rows={ALWAYS} />
            </tbody>
          </table>
        </ModalFocusScope>
      </div>
    </>
  );
}
