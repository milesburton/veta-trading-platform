import { useSignal } from "@preact/signals-react";
import { CHAT_BUTTON } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  useListChatDirectoryQuery,
  useOpenConversationMutation,
} from "@veta/frontend/store/chatApi.ts";

/** Pick people from the directory: one person is a 1:1, more (or a title) is a group. */
export function NewChat({ onOpened }: { onOpened: (id: string) => void }) {
  const { data: people = [] } = useListChatDirectoryQuery();
  const [open, state] = useOpenConversationMutation();
  const chosen = useSignal<string[]>([]);
  const title = useSignal("");
  const toggle = (id: string) => {
    chosen.value = chosen.value.includes(id)
      ? chosen.value.filter((x) => x !== id)
      : [...chosen.value, id];
  };
  const group = chosen.value.length > 1 || title.value.trim() !== "";
  const start = async () => {
    const res = await open({
      kind: group ? "group" : "direct",
      members: chosen.value,
      ...(group ? { title: title.value.trim() } : {}),
    });
    if ("data" in res && res.data) onOpened(res.data.conversationId);
  };
  return (
    <div className="flex flex-col gap-2" data-testid="chat-new">
      <ul className="flex max-h-48 flex-col overflow-y-auto" aria-label="People">
        {people.map((p) => (
          <li key={p.id}>
            <label className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-panel">
              <input
                type="checkbox"
                data-testid={`chat-person-${p.id}`}
                checked={chosen.value.includes(p.id)}
                onChange={() => toggle(p.id)}
              />
              <span className="flex-1 truncate text-secondary">{p.name}</span>
              <span className="text-[10px] text-muted">
                {[p.role, p.firm].filter(Boolean).join(" · ")}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <input
        className={INPUT}
        placeholder="Group name (optional)"
        aria-label="Group name"
        data-testid="chat-title"
        value={title.value}
        onChange={(e) => {
          title.value = e.target.value;
        }}
      />
      <button
        type="button"
        className={CHAT_BUTTON}
        data-testid="chat-start"
        disabled={chosen.value.length === 0 || state.isLoading}
        onClick={() => void start()}
      >
        {group ? "Start group" : "Start chat"}
      </button>
      {state.error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </p>
      )}
    </div>
  );
}
