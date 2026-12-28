import { useSignal } from "@preact/signals-react";
import {
  type NewsSource,
  useCreateNewsSourceMutation,
  useDeleteNewsSourceMutation,
  useGetNewsSourcesQuery,
  useTestNewsSourceMutation,
  useToggleNewsSourceMutation,
  useUpdateNewsSourceMutation,
} from "@veta/frontend/store/newsApi.ts";

interface SourceFormProps {
  initial?: NewsSource;
  onCancel: () => void;
  onSave: (values: {
    label: string;
    rssTemplate: string;
    symbolSpecific: boolean;
    apiKey?: string | null;
  }) => void;
  saving: boolean;
}

function SourceForm({ initial, onCancel, onSave, saving }: SourceFormProps) {
  const label = useSignal(initial?.label ?? "");
  const rssTemplate = useSignal(initial?.rssTemplate ?? "");
  const symbolSpecific = useSignal(initial?.symbolSpecific ?? false);
  const apiKey = useSignal("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.value.trim() || !rssTemplate.value.trim()) return;
    const apiKeyVal = apiKey.value.trim();
    onSave({
      label: label.value.trim(),
      rssTemplate: rssTemplate.value.trim(),
      symbolSpecific: symbolSpecific.value,
      apiKey: apiKeyVal === "" ? undefined : apiKeyVal === "CLEAR" ? null : apiKeyVal,
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-2 p-3 bg-surface/80 rounded-lg border border-divider"
    >
      <p className="text-[10px] font-semibold text-label uppercase tracking-wide">
        {initial ? "Edit Source" : "Add Source"}
      </p>
      <input
        type="text"
        placeholder="Label (e.g. Reuters)"
        value={label.value}
        onChange={(e) => {
          label.value = e.target.value;
        }}
        required
        className="w-full bg-panel border border-divider focus:border-muted outline-none rounded px-2 py-1 text-[11px] text-secondary placeholder-subtle"
      />
      <input
        type="text"
        placeholder="RSS URL (use {symbol} for symbol-specific)"
        value={rssTemplate.value}
        onChange={(e) => {
          rssTemplate.value = e.target.value;
        }}
        required
        className="w-full bg-panel border border-divider focus:border-muted outline-none rounded px-2 py-1 text-[11px] text-secondary placeholder-subtle"
      />
      <input
        type="password"
        placeholder={
          initial?.apiKeyConfigured
            ? "API key (leave blank to keep existing)"
            : "API key (optional)"
        }
        value={apiKey.value}
        onChange={(e) => {
          apiKey.value = e.target.value;
        }}
        autoComplete="new-password"
        className="w-full bg-panel border border-divider focus:border-muted outline-none rounded px-2 py-1 text-[11px] text-secondary placeholder-subtle"
      />
      {initial?.apiKeyConfigured && (
        <p className="text-[9px] text-muted">
          Key configured. Leave blank to keep it, or enter a new one to replace it. Type{" "}
          <code className="text-amber-400">CLEAR</code> to remove it.
        </p>
      )}
      <label className="flex items-center gap-2 text-[11px] text-label cursor-pointer select-none">
        <input
          type="checkbox"
          checked={symbolSpecific.value}
          onChange={(e) => {
            symbolSpecific.value = e.target.checked;
          }}
          className="accent-emerald-500"
        />
        Symbol-specific (URL contains <code className="text-emerald-400">{"{symbol}"}</code>)
      </label>
      <div className="flex gap-2 justify-end mt-1">
        <button
          type="button"
          onClick={onCancel}
          className="text-[10px] text-muted hover:text-default px-2 py-1 rounded border border-divider hover:border-muted transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !label.value.trim() || !rssTemplate.value.trim()}
          className="text-[10px] text-emerald-400 border border-emerald-700/50 hover:bg-emerald-900/20 px-2 py-1 rounded transition-colors disabled:opacity-40"
        >
          {saving ? "Saving…" : initial ? "Save" : "Add"}
        </button>
      </div>
    </form>
  );
}

export function NewsSourcesPanel() {
  const { data: sources = [], isLoading, isError, refetch } = useGetNewsSourcesQuery();
  const [toggleSource, { isLoading: toggling, originalArgs: togglingId }] =
    useToggleNewsSourceMutation();
  const [createSource, { isLoading: creating }] = useCreateNewsSourceMutation();
  const [updateSource, { isLoading: updating }] = useUpdateNewsSourceMutation();
  const [deleteSource] = useDeleteNewsSourceMutation();
  const [testSource, { isLoading: testing, originalArgs: testingId }] = useTestNewsSourceMutation();

  const showAddForm = useSignal(false);
  const editingId = useSignal<string | null>(null);
  const confirmDeleteId = useSignal<string | null>(null);
  const testResult = useSignal<{ id: string; ok: boolean; itemCount: number; url: string } | null>(
    null
  );

  async function handleCreate(values: {
    label: string;
    rssTemplate: string;
    symbolSpecific: boolean;
    apiKey?: string | null;
  }) {
    const { apiKey, ...rest } = values;
    await createSource({ ...rest, enabled: true, ...(apiKey != null ? { apiKey } : {}) });
    showAddForm.value = false;
  }

  async function handleUpdate(
    id: string,
    values: {
      label: string;
      rssTemplate: string;
      symbolSpecific: boolean;
      apiKey?: string | null;
    }
  ) {
    const { apiKey, ...rest } = values;
    await updateSource({ id, ...rest, ...(apiKey !== undefined ? { apiKey } : {}) });
    editingId.value = null;
  }

  async function handleDelete(id: string) {
    await deleteSource(id);
    confirmDeleteId.value = null;
  }

  return (
    <div className="flex flex-col h-full bg-page text-default">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-panel shrink-0">
        <span className="text-xs font-semibold text-label uppercase tracking-wide">
          News Sources
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              showAddForm.value = !showAddForm.value;
              editingId.value = null;
            }}
            title="Add news source"
            aria-label="Add news source"
            className="text-[10px] text-emerald-400 hover:text-emerald-300 transition-colors px-1.5 py-0.5 rounded border border-emerald-700/50 hover:border-emerald-600"
          >
            + Add
          </button>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isLoading}
            title="Refresh news source list"
            aria-label="Refresh news sources"
            className="text-[10px] text-muted hover:text-default transition-colors disabled:opacity-40 px-1 py-0.5 rounded border border-divider hover:border-muted"
          >
            ↺
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2">
        {showAddForm.value && (
          <SourceForm
            onCancel={() => {
              showAddForm.value = false;
            }}
            onSave={handleCreate}
            saving={creating}
          />
        )}

        {isLoading && (
          <div className="flex items-center justify-center flex-1">
            <span className="text-[11px] text-muted">Loading sources…</span>
          </div>
        )}

        {!isLoading && isError && (
          <div className="flex flex-col items-center justify-center gap-2 flex-1 px-4 text-center">
            <span className="text-[11px] text-red-400/70">
              Could not reach news-aggregator service
            </span>
            <button
              type="button"
              onClick={() => refetch()}
              className="text-[10px] text-muted hover:text-default border border-divider hover:border-muted px-2 py-0.5 rounded transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !isError && sources.length === 0 && !showAddForm.value && (
          <div className="flex items-center justify-center flex-1">
            <span className="text-[11px] text-muted">
              No sources configured. Click + Add to create one.
            </span>
          </div>
        )}

        {!isLoading &&
          !isError &&
          sources.map((source) => (
            <div key={source.id}>
              {editingId.value === source.id ? (
                <SourceForm
                  initial={source}
                  onCancel={() => {
                    editingId.value = null;
                  }}
                  onSave={(v) => handleUpdate(source.id, v)}
                  saving={updating}
                />
              ) : confirmDeleteId.value === source.id ? (
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-red-900/20 border border-red-700/40">
                  <span className="flex-1 text-[11px] text-default">
                    Delete &ldquo;{source.label}&rdquo;?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      confirmDeleteId.value = null;
                    }}
                    className="text-[10px] text-muted hover:text-default px-2 py-0.5 rounded border border-divider transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(source.id)}
                    className="text-[10px] text-red-400 hover:text-red-300 border border-red-700/50 hover:bg-red-900/20 px-2 py-0.5 rounded transition-colors"
                  >
                    Delete
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface/60 border border-panel group">
                  {/* Status dot */}
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      source.enabled ? "bg-emerald-400" : "border border-muted"
                    }`}
                  />

                  {/* Source info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-medium text-secondary truncate">
                        {source.label}
                      </span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-mono border shrink-0 ${
                          source.symbolSpecific
                            ? "text-blue-400 border-blue-700/40 bg-blue-900/20"
                            : "text-muted border-divider/40 bg-panel/40"
                        }`}
                      >
                        {source.symbolSpecific ? "symbol-specific" : "general"}
                      </span>
                      {source.apiKeyConfigured && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded font-mono border shrink-0 text-amber-400 border-amber-700/40 bg-amber-900/20">
                          key
                        </span>
                      )}
                    </div>
                    {source.rssTemplate && (
                      <span
                        className="text-[9px] text-muted truncate block"
                        title={source.rssTemplate}
                      >
                        {source.rssTemplate}
                      </span>
                    )}
                    {/* Health row */}
                    <div className="flex items-center gap-2 mt-0.5">
                      {source.health.lastSuccess != null ? (
                        <span className="text-[9px] text-emerald-400/70">
                          ✓ {source.health.itemCount} items ·{" "}
                          {new Date(source.health.lastSuccess).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      ) : (
                        <span className="text-[9px] text-muted">No fetch yet</span>
                      )}
                      {source.health.lastError && (
                        <span
                          className="text-[9px] text-red-400/70 truncate"
                          title={source.health.lastError}
                        >
                          ✗ {source.health.lastError}
                        </span>
                      )}
                    </div>
                    {/* Test result */}
                    {testResult.value?.id === source.id && (
                      <div
                        className={`text-[9px] mt-0.5 ${
                          testResult.value.ok ? "text-emerald-400" : "text-red-400"
                        }`}
                      >
                        {testResult.value.ok
                          ? `✓ Test OK — ${testResult.value.itemCount} items`
                          : `✗ Test failed — ${testResult.value.url}`}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        testResult.value = null;
                        const r = await testSource(source.id);
                        if ("data" in r && r.data) {
                          const d = r.data;
                          testResult.value = {
                            id: source.id,
                            ok: d.ok ?? false,
                            itemCount: d.itemCount ?? 0,
                            url: d.url ?? "",
                          };
                        }
                      }}
                      disabled={testing && testingId === source.id}
                      title={`Test ${source.label}`}
                      className="text-[10px] text-muted hover:text-cyan-400 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 px-1.5 py-0.5 rounded border border-divider hover:border-cyan-700/50 transition-all disabled:opacity-40"
                    >
                      {testing && testingId === source.id ? "…" : "Test"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        editingId.value = source.id;
                        showAddForm.value = false;
                      }}
                      title={`Edit ${source.label}`}
                      className="text-[10px] text-muted hover:text-default opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 px-1.5 py-0.5 rounded border border-divider hover:border-muted transition-all"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        confirmDeleteId.value = source.id;
                      }}
                      title={`Delete ${source.label}`}
                      className="text-[10px] text-muted hover:text-red-400 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 px-1.5 py-0.5 rounded border border-divider hover:border-red-700/50 transition-all"
                    >
                      ✕
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSource(source.id)}
                      disabled={toggling && togglingId === source.id}
                      title={source.enabled ? `Disable ${source.label}` : `Enable ${source.label}`}
                      aria-pressed={source.enabled}
                      className={`text-[10px] px-2.5 py-1 rounded border transition-colors disabled:opacity-40 ${
                        source.enabled
                          ? "text-red-400 border-red-700/50 hover:bg-red-900/20 hover:border-red-600"
                          : "text-emerald-400 border-emerald-700/50 hover:bg-emerald-900/20 hover:border-emerald-600"
                      }`}
                    >
                      {toggling && togglingId === source.id
                        ? "…"
                        : source.enabled
                          ? "Disable"
                          : "Enable"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}
