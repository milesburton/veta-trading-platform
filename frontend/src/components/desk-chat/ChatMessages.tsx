import { AXE_SIDE, CHAT_BUTTON, clock } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { errorText } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useRfqFromMessageMutation } from "@veta/frontend/store/chatApi.ts";
import type { ChatMessage, MessageKind } from "@veta/frontend/types/deskChat.ts";

type View = (props: { m: ChatMessage }) => React.JSX.Element;

/** Sends the message's price request to the dealers as an RFQ. */
function PriceButton({ m, label }: { m: ChatMessage; label: string }) {
  const [ask, state] = useRfqFromMessageMutation();
  return (
    <>
      <button
        type="button"
        className={`${CHAT_BUTTON} self-start`}
        data-testid={`chat-rfq-${m.seq}`}
        disabled={state.isLoading}
        onClick={() => void ask({ conversationId: m.conversationId, seq: m.seq })}
      >
        {state.data ? `Sent ${state.data.rfqId}` : label}
      </button>
      {state.error && (
        <span className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </span>
      )}
    </>
  );
}

const Text: View = ({ m }) => <p className="whitespace-pre-wrap break-words">{m.body}</p>;

const Quote: View = ({ m }) => (
  <div className="flex flex-col gap-1">
    <p className="whitespace-pre-wrap break-words">{m.body}</p>
    <div className="flex flex-col gap-1 rounded border border-blue-800 bg-blue-950/40 p-1.5">
      <span className="text-[10px] text-blue-300">Price request · {m.quote?.description}</span>
      <PriceButton m={m} label="Request price" />
    </div>
  </div>
);

const Axe: View = ({ m }) => (
  <div
    className="flex flex-col gap-1 rounded border border-emerald-800 bg-emerald-950/40 p-1.5"
    data-testid="chat-axe"
  >
    <span className="text-[10px] font-semibold uppercase text-emerald-300">
      Axe · {m.axe ? AXE_SIDE[m.axe.side] : ""}
    </span>
    <span className="text-secondary">{m.axe?.description}</span>
    <span className="text-[10px] text-muted">
      {[m.axe?.size, m.axe?.level, m.axe?.note].filter(Boolean).join(" · ")}
    </span>
    <PriceButton m={m} label="Ask for a price" />
  </div>
);

const System: View = ({ m }) => <p className="text-center text-[10px] text-muted">{m.body}</p>;

const VIEWS: Record<MessageKind, View> = { text: Text, quote: Quote, axe: Axe, system: System };

export function MessageRow({ m, mine }: { m: ChatMessage; mine: boolean }) {
  const Body = VIEWS[m.kind];
  if (m.kind === "system") {
    return (
      <li data-testid={`chat-message-${m.seq}`}>
        <Body m={m} />
      </li>
    );
  }
  return (
    <li
      className={`flex max-w-sm flex-col gap-0.5 rounded px-2 py-1 ${
        mine ? "self-end bg-blue-900/40" : "self-start bg-panel"
      }`}
      data-testid={`chat-message-${m.seq}`}
    >
      <span className="flex gap-2 text-[10px] text-muted">
        <span className="font-semibold text-secondary">{m.senderName}</span>
        <span>{clock(m.sentAt)}</span>
      </span>
      <Body m={m} />
    </li>
  );
}
