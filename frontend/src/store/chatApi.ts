import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  ChainCheck,
  ChatMember,
  ChatMessage,
  ComplianceSearch,
  Conversation,
  ConversationSummary,
  ConversationThread,
  NewChatMessage,
  NewConversation,
} from "@veta/frontend/types/deskChat.ts";
import type { RatesRfq } from "@veta/frontend/types/ratesRfq.ts";

const path = (id: string) => `/conversations/${encodeURIComponent(id)}`;

/** The query string for a compliance search, without empty fields. */
export const searchParams = (s: ComplianceSearch): string =>
  new URLSearchParams(
    Object.entries(s)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)])
  ).toString();

/** Desk chat; the gateway adds who is asking, so no actor is sent from here. */
export const chatApi = createApi({
  reducerPath: "chatApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/chat", credentials: "include" }),
  tagTypes: ["Conversations", "Thread"],
  endpoints: (builder) => ({
    listChatDirectory: builder.query<ChatMember[], void>({
      query: () => "/directory",
      transformResponse: (raw: { users: ChatMember[] }) => raw.users,
    }),
    listConversations: builder.query<ConversationSummary[], void>({
      query: () => "/conversations",
      transformResponse: (raw: { conversations: ConversationSummary[] }) => raw.conversations,
      providesTags: ["Conversations"],
    }),
    openConversation: builder.mutation<Conversation, NewConversation>({
      query: (body) => ({ url: "/conversations", method: "POST", body }),
      invalidatesTags: ["Conversations"],
    }),
    getThread: builder.query<ConversationThread, string>({
      query: (id) => `${path(id)}/messages`,
      providesTags: (_r, _e, id) => [{ type: "Thread", id }],
    }),
    sendChatMessage: builder.mutation<ChatMessage, NewChatMessage>({
      query: ({ conversationId, ...body }) => ({
        url: `${path(conversationId)}/messages`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, m) => [{ type: "Thread", id: m.conversationId }, "Conversations"],
    }),
    markChatRead: builder.mutation<{ ok: boolean }, { conversationId: string; seq: number }>({
      query: ({ conversationId, seq }) => ({
        url: `${path(conversationId)}/read`,
        method: "POST",
        body: { seq },
      }),
      invalidatesTags: ["Conversations"],
    }),
    rfqFromMessage: builder.mutation<RatesRfq, { conversationId: string; seq: number }>({
      query: ({ conversationId, seq }) => ({
        url: `${path(conversationId)}/messages/${seq}/rfq`,
        method: "POST",
        body: {},
      }),
      invalidatesTags: (_r, _e, m) => [{ type: "Thread", id: m.conversationId }],
    }),
    openRfqThread: builder.mutation<Conversation, string>({
      query: (rfqId) => ({ url: `/rfq/${encodeURIComponent(rfqId)}`, method: "POST", body: {} }),
      invalidatesTags: ["Conversations"],
    }),
    searchChat: builder.query<
      { messages: ChatMessage[]; titles: Record<string, string> },
      ComplianceSearch
    >({
      query: (s) => `/compliance/messages?${searchParams(s)}`,
    }),
    verifyChat: builder.mutation<ChainCheck, void>({
      query: () => "/compliance/verify",
    }),
  }),
});

export const {
  useListChatDirectoryQuery,
  useListConversationsQuery,
  useOpenConversationMutation,
  useGetThreadQuery,
  useSendChatMessageMutation,
  useMarkChatReadMutation,
  useRfqFromMessageMutation,
  useOpenRfqThreadMutation,
  useSearchChatQuery,
  useVerifyChatMutation,
} = chatApi;
