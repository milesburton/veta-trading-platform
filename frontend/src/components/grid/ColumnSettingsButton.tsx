import { useSignal } from "@preact/signals-react";
import type { ColDef } from "@veta/frontend/types/gridPrefs.ts";
import { ModalFocusScope } from "../ModalFocusScope.tsx";

/** Pixels one Narrower/Wider press changes a column by. */
const COLUMN_WIDTH_STEP = 20;
const DEFAULT_MIN_WIDTH = 40;

interface ColumnControls {
  cols: ColDef[];
  getWidth: (key: string) => number;
  onResize: (key: string, width: number) => void;
  /** Present when the grid lets columns be reordered. */
  onReorder?: (fromKey: string, toKey: string) => void;
}

const stepButton =
  "min-w-6 min-h-6 px-1.5 rounded border border-divider bg-panel text-secondary hover:bg-divider disabled:opacity-40 disabled:cursor-not-allowed";

function ColumnRow({
  col,
  index,
  cols,
  getWidth,
  onResize,
  onReorder,
}: ColumnControls & { col: ColDef; index: number }) {
  const width = getWidth(col.key);
  const min = col.minWidth ?? DEFAULT_MIN_WIDTH;
  const move = (delta: -1 | 1) => {
    const neighbour = cols[index + delta];
    if (neighbour) onReorder?.(col.key, neighbour.key);
  };
  return (
    <li className="flex items-center gap-1.5 py-1" data-testid={`column-settings-${col.key}`}>
      <span className="flex-1 min-w-0 truncate text-xs text-secondary">{col.label || col.key}</span>
      <span className="w-12 text-right text-[11px] tabular-nums text-label">{width} px</span>
      <button
        type="button"
        className={stepButton}
        aria-label={`Narrower: ${col.label || col.key}`}
        disabled={width <= min}
        onClick={() => onResize(col.key, Math.max(min, width - COLUMN_WIDTH_STEP))}
      >
        −
      </button>
      <button
        type="button"
        className={stepButton}
        aria-label={`Wider: ${col.label || col.key}`}
        onClick={() => onResize(col.key, width + COLUMN_WIDTH_STEP)}
      >
        +
      </button>
      {onReorder && (
        <>
          <button
            type="button"
            className={stepButton}
            aria-label={`Move ${col.label || col.key} left`}
            disabled={index === 0}
            onClick={() => move(-1)}
          >
            ←
          </button>
          <button
            type="button"
            className={stepButton}
            aria-label={`Move ${col.label || col.key} right`}
            disabled={index === cols.length - 1}
            onClick={() => move(1)}
          >
            →
          </button>
        </>
      )}
    </li>
  );
}

function ColumnSettingsDialog({
  title,
  onClose,
  ...controls
}: ColumnControls & { title: string; onClose: () => void }) {
  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <ModalFocusScope
        onEscape={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="column-settings-title"
        data-testid="column-settings-dialog"
        className="bg-surface border border-divider rounded-lg shadow-2xl w-full max-w-sm mx-4 p-4 flex flex-col gap-3 max-h-[80vh]"
      >
        <p id="column-settings-title" className="text-sm font-semibold text-secondary">
          {title}
        </p>
        <ul className="overflow-y-auto divide-y divide-panel">
          {controls.cols.map((col, index) => (
            <ColumnRow key={col.key} col={col} index={index} {...controls} />
          ))}
        </ul>
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="column-settings-done"
            onClick={onClose}
            className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs transition-colors"
          >
            Done
          </button>
        </div>
      </ModalFocusScope>
    </div>
  );
}

/**
 * Opens a list of the grid's columns with buttons to resize and reorder
 * them: the click-only alternative to dragging header edges (WCAG 2.5.7).
 */
export function ColumnSettingsButton({ title, ...controls }: ColumnControls & { title: string }) {
  const open = useSignal(false);
  const close = () => {
    open.value = false;
  };
  return (
    <>
      <button
        type="button"
        data-testid="column-settings-btn"
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        onClick={() => {
          open.value = true;
        }}
        className="inline-flex items-center justify-center min-w-6 min-h-6 rounded text-muted hover:text-secondary transition-colors"
      >
        <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
          <path d="M1 2h4v12H1V2Zm5 0h4v12H6V2Zm5 0h4v12h-4V2Zm1 1v10h2V3h-2ZM7 3v10h2V3H7ZM2 3v10h2V3H2Z" />
        </svg>
      </button>
      {open.value && <ColumnSettingsDialog title={title} onClose={close} {...controls} />}
    </>
  );
}
