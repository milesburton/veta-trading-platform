import { ModalFocusScope } from "./ModalFocusScope.tsx";

interface Props {
  workspaceName: string;
  description: string;
  onDescriptionChange: (description: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ShareWorkspaceDialog({
  workspaceName,
  description,
  onDescriptionChange,
  onCancel,
  onConfirm,
}: Props) {
  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <ModalFocusScope
        onEscape={onCancel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-workspace-title"
        className="bg-surface border border-divider rounded-lg shadow-2xl w-full max-w-sm mx-4 p-4 flex flex-col gap-3"
      >
        <p id="share-workspace-title" className="text-sm font-semibold text-secondary">
          Share &ldquo;{workspaceName}&rdquo;
        </p>
        <textarea
          rows={3}
          aria-label="Workspace description"
          placeholder="Add a description so others know what this workspace is for… (optional)"
          value={description}
          onChange={(e) => onDescriptionChange(e.currentTarget.value)}
          className="w-full bg-panel border border-divider rounded px-3 py-2 text-xs text-secondary placeholder-subtle focus:outline-none focus:border-muted resize-none"
        />
        <div className="flex gap-2 justify-end">
          <button
            type="button"
            title="Cancel sharing"
            onClick={onCancel}
            className="px-3 py-1.5 rounded text-xs text-label hover:text-secondary transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            title="Share workspace and copy link"
            onClick={onConfirm}
            className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs transition-colors"
          >
            Share &amp; copy link
          </button>
        </div>
      </ModalFocusScope>
    </div>
  );
}
