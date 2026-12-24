import { useSignal } from "@preact/signals-react";
import { AxeForm } from "@veta/frontend/components/desk-chat/AxeForm.tsx";
import { AXE_ROLES, CHAT_BUTTON, lastSeq } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { MessageRow } from "@veta/frontend/components/desk-chat/ChatMessages.tsx";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  useGetThreadQuery,
  useMarkChatReadMutation,
  useSendChatMessageMutation,
} from "@veta/frontend/store/chatApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import type { Receipt } from "@veta/frontend/types/deskChat.ts";
import { useEffect } from "react";

/** Who has read up to the latest message. */
function Receipts({ receipts, last }: { receipts: Receipt[]; last: number }) {
  const seen = receipts.filter((r) => last > 0 && r.seq >= last);
  if (seen.length === 0) return null;
  return (
    <p className="text-right text-[10px] text-muted" data-testid="chat-receipts">
      Seen by {seen.map((r) => r.name).join(", ")}
    </p>
  );
}

function Composer({ conversationId }: { conversationId: string }) {
  const role = useAppSelector((s) => s.auth.user?.role ?? "");
  const text = useSignal("");
  const axe = useSignal(false);
  const [send, state] = useSendChatMessageMutation();
  const submit = async () => {
    const body = text.value.trim();
    if (!body) return;
    const res = await send({ conversationId, body });
    if ("data" in res) text.value = "";
  };
  return (
    <div className="flex flex-col gap-1">
      {axe.value && (
        <AxeForm
          conversationId={conversationId}
          onDone={() => {
            axe.value = false;
          }}
        />
      )}
      <div className="flex gap-1">
        <input
          className={`${INPUT} flex-1`}
          placeholder="Message, or a price: 1y5y payer 100m vs 4.00?"
          aria-label="Message"
          data-testid="chat-input"
          value={text.value}
          onChange={(e) => {
            text.value = e.target.value;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
        />
        {AXE_ROLES.has(role) && (
          <button
            type="button"
            className="rounded bg-emerald-800 px-2 text-[11px] font-semibold text-emerald-100"
            data-testid="chat-axe-toggle"
            aria-pressed={axe.value}
            onClick={() => {
              axe.value = !axe.value;
            }}
          >
            Axe
          </button>
        )}
        <button
          type="button"
          className={CHAT_BUTTON}
          data-testid="chat-send"
          disabled={state.isLoading}
          onClick={() => void submit()}
        >
          Send
        </button>
      </div>
      {state.error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </p>
      )}
    </div>
  );
}

/** One conversation: messages polled every two seconds, marked read as they arrive. */
export function ChatThread({ conversationId }: { conversationId: string }) {
  const userId = useAppSelector((s) => s.auth.user?.id);
  const { data } = useGetThreadQuery(conversationId, { pollingInterval: 2_000 });
  const [markRead] = useMarkChatReadMutation();
  const messages = data?.messages ?? [];
  const last = lastSeq(messages);
  useEffect(() => {
    if (last > 0) void markRead({ conversationId, seq: last });
  }, [conversationId, last, markRead]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="chat-thread">
      <ol className="flex min-h-24 flex-1 flex-col gap-1 overflow-y-auto">
        {messages.map((m) => (
          <MessageRow key={m.seq} m={m} mine={m.senderId === userId} />
        ))}
      </ol>
      <Receipts receipts={data?.receipts ?? []} last={last} />
      <Composer conversationId={conversationId} />
    </div>
  );
}
