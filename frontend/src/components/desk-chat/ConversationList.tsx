import type { Signal } from "@preact/signals-react";
import { clock, othersOnline, preview } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import type { ConversationSummary } from "@veta/frontend/types/deskChat.ts";

const KIND_LABEL = { direct: "1:1", group: "Group", rfq: "RFQ" } as const;

function Row({ c, selected }: { c: ConversationSummary; selected: Signal<string | null> }) {
  const userId = useAppSelector((s) => s.auth.user?.id);
  const on = selected.value === c.conversationId;
  return (
    <li>
      <button
        type="button"
        data-testid={`chat-conversation-${c.conversationId}`}
        aria-current={on}
        onClick={() => {
          selected.value = c.conversationId;
        }}
        className={`flex w-full flex-col gap-0.5 rounded px-2 py-1 text-left ${
          on ? "bg-blue-900/50" : "hover:bg-panel"
        }`}
      >
        <span className="flex items-center gap-1">
          <span
            role="img"
            aria-label={othersOnline(c, userId) > 0 ? "Online" : "Away"}
            className={`h-1.5 w-1.5 rounded-full ${
              othersOnline(c, userId) > 0 ? "bg-emerald-400" : "border border-muted"
            }`}
            title={othersOnline(c, userId) > 0 ? "Online" : "Away"}
          />
          <span className="flex-1 truncate font-semibold text-secondary">{c.title}</span>
          <span className="text-[9px] text-muted">{KIND_LABEL[c.kind]}</span>
          {c.unread > 0 && (
            <span
              className="rounded-full bg-blue-600 px-1.5 text-[10px] font-semibold text-white"
              data-testid="chat-unread"
            >
              {c.unread}
            </span>
          )}
        </span>
        <span className="flex gap-1 text-[10px] text-muted">
          <span className="flex-1 truncate">{preview(c)}</span>
          {c.last && <span>{clock(c.last.sentAt)}</span>}
        </span>
      </button>
    </li>
  );
}

/** Conversations, most recent first, with unread counts and who is online. */
export function ConversationList({
  rows,
  selected,
}: {
  rows: ConversationSummary[];
  selected: Signal<string | null>;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-muted" data-testid="chat-none">
        No conversations yet. Start one with New chat.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-0.5" data-testid="chat-conversations">
      {rows.map((c) => (
        <Row key={c.conversationId} c={c} selected={selected} />
      ))}
    </ul>
  );
}
