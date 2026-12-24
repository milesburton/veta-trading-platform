import { configureStore } from "@reduxjs/toolkit";
import { chatApi, searchParams } from "@veta/frontend/store/chatApi";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const NativeRequest = Request;

describe("chatApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("drops empty search fields", () => {
    expect(searchParams({ q: "payer", userId: "", limit: 50 })).toBe("q=payer&limit=50");
  });

  it("hits the gateway chat routes and unwraps the lists", async () => {
    vi.stubGlobal(
      "Request",
      class extends NativeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(typeof input === "string" ? `http://localhost${input}` : input, init);
        }
      }
    );
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const req = input as Request;
      const url = new URL(req.url);
      calls.push(`${req.method} ${url.pathname}${url.search}`);
      return new Response(
        JSON.stringify({ users: [{ id: "bob" }], conversations: [{ conversationId: "C1" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    const store = configureStore({
      reducer: { [chatApi.reducerPath]: chatApi.reducer },
      middleware: (gdm) => gdm().concat(chatApi.middleware),
    });
    const { endpoints } = chatApi;
    const users = await store.dispatch(endpoints.listChatDirectory.initiate());
    const list = await store.dispatch(endpoints.listConversations.initiate());
    await store.dispatch(endpoints.getThread.initiate("C 1"));
    await store.dispatch(endpoints.openConversation.initiate({ kind: "direct", members: ["bob"] }));
    await store.dispatch(endpoints.sendChatMessage.initiate({ conversationId: "C1", body: "hi" }));
    await store.dispatch(endpoints.markChatRead.initiate({ conversationId: "C1", seq: 3 }));
    await store.dispatch(endpoints.rfqFromMessage.initiate({ conversationId: "C1", seq: 2 }));
    await store.dispatch(endpoints.openRfqThread.initiate("RR1"));
    await store.dispatch(endpoints.searchChat.initiate({ q: "payer" }));
    await store.dispatch(endpoints.verifyChat.initiate());
    expect(users.data).toEqual([{ id: "bob" }]);
    expect(list.data).toEqual([{ conversationId: "C1" }]);
    expect(calls).toEqual(
      expect.arrayContaining([
        "GET /api/gateway/chat/directory",
        "GET /api/gateway/chat/conversations",
        "GET /api/gateway/chat/conversations/C%201/messages",
        "POST /api/gateway/chat/conversations",
        "POST /api/gateway/chat/conversations/C1/messages",
        "POST /api/gateway/chat/conversations/C1/read",
        "POST /api/gateway/chat/conversations/C1/messages/2/rfq",
        "POST /api/gateway/chat/rfq/RR1",
        "GET /api/gateway/chat/compliance/messages?q=payer",
        "GET /api/gateway/chat/compliance/verify",
      ])
    );
  });
});
