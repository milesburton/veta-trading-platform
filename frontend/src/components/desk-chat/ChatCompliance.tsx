import { useSignal } from "@preact/signals-react";
import { CHAT_BUTTON, stamp } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  searchParams,
  useSearchChatQuery,
  useVerifyChatMutation,
} from "@veta/frontend/store/chatApi.ts";
import type { ChainCheck } from "@veta/frontend/types/deskChat.ts";

function ChainResult({ check }: { check: ChainCheck }) {
  const ok = check.breaks.length === 0;
  return (
    <p
      className={`text-[10px] ${ok ? "text-emerald-400" : "text-red-400"}`}
      data-testid="chat-verify-result"
    >
      {ok
        ? `Chain intact: ${check.messages} messages in ${check.conversations} conversations`
        : `${check.breaks.length} breaks: ${check.breaks
            .map((b) => `${b.conversationId} #${b.seq} ${b.problem}`)
            .join("; ")}`}
    </p>
  );
}

/** The chat record for compliance: search every conversation, export it, check the hash chain. */
export function ChatCompliance() {
  const q = useSignal("");
  const filter = { q: q.value.trim(), limit: 200 };
  const { data, error } = useSearchChatQuery(filter);
  const [verify, check] = useVerifyChatMutation();
  const rows = data?.messages ?? [];
  return (
    <div className="flex flex-col gap-2" data-testid="chat-compliance">
      <div className="flex gap-1">
        <input
          className={`${INPUT} flex-1`}
          placeholder="Search all messages"
          aria-label="Search all messages"
          data-testid="chat-search"
          value={q.value}
          onChange={(e) => {
            q.value = e.target.value;
          }}
        />
        <a
          className={CHAT_BUTTON}
          data-testid="chat-export"
          href={`/api/gateway/chat/compliance/export?${searchParams({ q: filter.q })}`}
        >
          Export CSV
        </a>
        <button
          type="button"
          className={CHAT_BUTTON}
          data-testid="chat-verify"
          onClick={() => void verify()}
        >
          Verify chain
        </button>
      </div>
      {check.data && <ChainResult check={check.data} />}
      {error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(error)}
        </p>
      )}
      <table className="w-full text-[10px]" data-testid="chat-search-results">
        <thead className="text-left text-muted">
          <tr>
            <th className="font-normal">UTC</th>
            <th className="font-normal">Conversation</th>
            <th className="font-normal">From</th>
            <th className="font-normal">Message</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.messageId} className="border-t border-divider align-top">
              <td className="whitespace-nowrap pr-1 tabular-nums">{stamp(m.sentAt)}</td>
              <td className="pr-1">{data?.titles[m.conversationId] ?? m.conversationId}</td>
              <td className="pr-1">{m.senderName}</td>
              <td className="break-words">{m.body}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-muted">
        Messages are append-only and hash-chained per conversation; the export holds every field
        needed for MiFID II record keeping.
      </p>
    </div>
  );
}
