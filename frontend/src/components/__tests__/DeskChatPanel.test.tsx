import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DeskChatPanel } from "@veta/frontend/components/DeskChatPanel";
import { RfqThread } from "@veta/frontend/components/rates-rfq/RfqThread";
import type {
  ChatMessage,
  ConversationSummary,
  ConversationThread,
} from "@veta/frontend/types/deskChat.ts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const open = vi.fn();
const send = vi.fn();
const markRead = vi.fn();
const toRfq = vi.fn();
const verify = vi.fn();
const openThread = vi.fn();
let conversations: ConversationSummary[] = [];
let thread: ConversationThread | undefined;
let verified: unknown;
let user = { id: "alice", role: "trader" };

vi.mock("../../store/ratesBookApi.ts", () => ({
  useGetRatesCatalogueQuery: () => ({ data: undefined }),
}));

vi.mock("../../store/chatApi.ts", () => ({
  searchParams: (s: Record<string, string>) => new URLSearchParams(s).toString(),
  useListChatDirectoryQuery: () => ({
    data: [
      { id: "bob", name: "Bob Hale", role: "sales", firm: null },
      { id: "cara", name: "Cara Lind", role: "external-client", firm: "Harbourline Pensions" },
    ],
  }),
  useListConversationsQuery: () => ({ data: conversations }),
  useOpenConversationMutation: () => [open, { isLoading: false, error: null }],
  useGetThreadQuery: () => ({ data: thread }),
  useSendChatMessageMutation: () => [send, { isLoading: false, error: null }],
  useMarkChatReadMutation: () => [markRead],
  useRfqFromMessageMutation: () => [toRfq, { isLoading: false, error: null }],
  useOpenRfqThreadMutation: () => [openThread, { data: { conversationId: "RFQ-RR1" } }],
  useSearchChatQuery: () => ({
    data: { messages: [message(1, "text", "morning")], titles: { "DM-alice--bob": "Bob Hale" } },
  }),
  useVerifyChatMutation: () => [verify, { data: verified }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (select: (s: unknown) => unknown) => select({ auth: { user } }),
}));

const ID = "DM-alice--bob";

function message(seq: number, kind: ChatMessage["kind"], body: string): ChatMessage {
  return {
    messageId: `M${seq}`,
    conversationId: ID,
    seq,
    senderId: seq % 2 ? "bob" : "alice",
    senderName: seq % 2 ? "Bob Hale" : "Alice",
    senderRole: "sales",
    kind,
    body,
    sentAt: Date.UTC(2026, 11, 24, 9, seq),
    prevHash: "0",
    hash: "1",
  };
}

const MEMBERS = [
  { id: "alice", name: "Alice", role: "trader" },
  { id: "bob", name: "Bob Hale", role: "sales" },
];

const SUMMARY: ConversationSummary = {
  conversationId: ID,
  kind: "direct",
  title: "Alice, Bob Hale",
  members: MEMBERS,
  createdBy: "alice",
  createdAt: 0,
  state: "OPEN",
  last: message(3, "text", "done"),
  unread: 2,
  online: { alice: true, bob: true },
};

const SWAPTION = {
  type: "option" as const,
  index: "SOFR" as const,
  option: {
    instrument: "swaption" as const,
    side: "payer" as const,
    expiryYears: 1,
    tenorYears: 5,
    strike: 0.04,
    vol: 0.2,
    notional: 100_000_000,
  },
};

beforeEach(() => {
  for (const f of [open, send, markRead, toRfq, verify])
    f.mockReset().mockResolvedValue({ data: {} });
  conversations = [SUMMARY];
  thread = {
    conversation: SUMMARY,
    messages: [
      message(1, "text", "morning"),
      {
        ...message(2, "quote", "1y5y payer 100m vs 4.00?"),
        quote: { product: SWAPTION, description: "USD SOFR 1y×5y payer swaption" },
      },
      {
        ...message(3, "axe", "Axe: we sell"),
        axe: { product: SWAPTION, side: "sell", description: "1y×5y payer", size: "250m" },
      },
      { ...message(4, "system", "Alice sent RFQ RR1"), senderId: "alice" },
    ],
    receipts: [{ id: "bob", name: "Bob Hale", seq: 4 }],
    online: { bob: true },
  };
  verified = undefined;
  user = { id: "alice", role: "trader" };
});

describe("DeskChatPanel", () => {
  it("lists conversations with unread counts and shows the thread", () => {
    render(<DeskChatPanel />);
    expect(screen.getByTestId("chat-unread").textContent).toBe("2");
    expect(screen.getByTestId("chat-message-1").textContent).toContain("morning");
    expect(screen.getByTestId("chat-axe").textContent).toContain("Desk sells");
    expect(screen.getByTestId("chat-receipts").textContent).toBe("Seen by Bob Hale");
    expect(markRead).toHaveBeenCalledWith({ conversationId: ID, seq: 4 });
  });

  it("sends a message and turns a quote message into an RFQ", async () => {
    render(<DeskChatPanel />);
    fireEvent.change(screen.getByTestId("chat-input"), { target: { value: "  hello " } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ conversationId: ID, body: "hello" }));
    fireEvent.click(screen.getByTestId("chat-rfq-2"));
    expect(toRfq).toHaveBeenCalledWith({ conversationId: ID, seq: 2 });
  });

  it("posts an axe from the desk", async () => {
    render(<DeskChatPanel />);
    fireEvent.click(screen.getByTestId("chat-axe-toggle"));
    fireEvent.click(screen.getByTestId("chat-axe-side-sell"));
    fireEvent.change(screen.getByTestId("chat-axe-size"), { target: { value: "250m" } });
    fireEvent.click(screen.getByTestId("chat-axe-post"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toMatchObject({
      conversationId: ID,
      kind: "axe",
      axe: { side: "sell", size: "250m" },
    });
  });

  it("hides the axe button and compliance view from clients", () => {
    user = { id: "cara", role: "external-client" };
    render(<DeskChatPanel />);
    expect(screen.queryByTestId("chat-axe-toggle")).toBeNull();
    expect(screen.queryByTestId("chat-view-compliance")).toBeNull();
  });

  it("starts a 1:1 with one person and a group with more", async () => {
    render(<DeskChatPanel />);
    fireEvent.click(screen.getByTestId("chat-view-new"));
    fireEvent.click(screen.getByTestId("chat-person-bob"));
    expect(screen.getByTestId("chat-start").textContent).toBe("Start chat");
    fireEvent.click(screen.getByTestId("chat-person-cara"));
    fireEvent.change(screen.getByTestId("chat-title"), { target: { value: "Harbourline" } });
    fireEvent.click(screen.getByTestId("chat-start"));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith({
        kind: "group",
        members: ["bob", "cara"],
        title: "Harbourline",
      })
    );
  });

  it("gives compliance a search, an export and a chain check", () => {
    user = { id: "eve", role: "compliance" };
    verified = { conversations: 1, messages: 4, breaks: [], verifiedAt: 0 };
    render(<DeskChatPanel />);
    fireEvent.click(screen.getByTestId("chat-view-compliance"));
    expect(screen.getByTestId("chat-search-results").textContent).toContain("Bob Hale");
    expect(screen.getByTestId("chat-export").getAttribute("href")).toContain(
      "/api/gateway/chat/compliance/export"
    );
    fireEvent.click(screen.getByTestId("chat-verify"));
    expect(verify).toHaveBeenCalled();
    expect(screen.getByTestId("chat-verify-result").textContent).toContain("Chain intact");
  });

  it("opens the chat on a client RFQ", () => {
    render(<RfqThread rfqId="RR1" />);
    expect(openThread).toHaveBeenCalledWith("RR1");
    expect(screen.getByTestId("chat-thread")).toBeTruthy();
  });

  it("says when there are no conversations", () => {
    conversations = [];
    render(<DeskChatPanel />);
    expect(screen.getByTestId("chat-none")).toBeTruthy();
  });
});
