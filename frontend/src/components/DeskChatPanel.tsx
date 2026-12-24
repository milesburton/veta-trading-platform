import { type Signal, useSignal } from "@preact/signals-react";
import { ChatCompliance } from "@veta/frontend/components/desk-chat/ChatCompliance.tsx";
import { COMPLIANCE_ROLES } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import { ChatThread } from "@veta/frontend/components/desk-chat/ChatThread.tsx";
import { ConversationList } from "@veta/frontend/components/desk-chat/ConversationList.tsx";
import { NewChat } from "@veta/frontend/components/desk-chat/NewChat.tsx";
import { ViewTabs } from "@veta/frontend/components/rates-book/ViewTabs.tsx";
import { useListConversationsQuery } from "@veta/frontend/store/chatApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

type View = "chats" | "new" | "compliance";

const VIEWS: { id: View; label: string }[] = [
  { id: "chats", label: "Chats" },
  { id: "new", label: "New chat" },
  { id: "compliance", label: "Compliance" },
];

function Chats({ selected }: { selected: Signal<string | null> }) {
  const { data = [] } = useListConversationsQuery(undefined, { pollingInterval: 2_000 });
  const id = data.some((c) => c.conversationId === selected.value)
    ? selected.value
    : (data[0]?.conversationId ?? null);
  return (
    <div className="flex min-h-0 flex-1 gap-2">
      <div className="w-2/5 min-w-32 overflow-y-auto">
        <ConversationList rows={data} selected={selected} />
      </div>
      {id && <ChatThread key={id} conversationId={id} />}
    </div>
  );
}

export function DeskChatPanel() {
  const view = useSignal<View>("chats");
  const selected = useSignal<string | null>(null);
  const role = useAppSelector((s) => s.auth.user?.role ?? "");
  const views = VIEWS.filter((v) => v.id !== "compliance" || COMPLIANCE_ROLES.has(role));
  const content: Record<View, React.JSX.Element> = {
    chats: <Chats selected={selected} />,
    new: (
      <NewChat
        onOpened={(id) => {
          selected.value = id;
          view.value = "chats";
        }}
      />
    ),
    compliance: <ChatCompliance />,
  };
  return (
    <div
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary"
      data-testid="desk-chat-panel"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Desk chat</span>
        <span className="rounded bg-blue-900/40 px-2 py-0.5 text-[10px] text-blue-300">
          Recorded for compliance
        </span>
      </div>
      <ViewTabs view={view} views={views} label="Desk chat view" testId="chat-view" />
      {content[view.value]}
    </div>
  );
}
