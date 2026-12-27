import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import {
  addAnonymousSocket,
  addUserSocket,
  broadcastAll,
  broadcastToRoles,
  broadcastToUser,
  removeSocket,
} from "../gateway/connections.ts";

function fakeSocket() {
  const sent: string[] = [];
  const ws = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (f: string) => sent.push(f) };
  return { ws: ws as unknown as WebSocket, sent };
}

test("[connections] broadcastAll skips anonymous sockets", () => {
  const anon = fakeSocket();
  const user = fakeSocket();
  addAnonymousSocket(anon.ws);
  addUserSocket("u-1", user.ws, "trader");
  broadcastAll({ event: "marketUpdate" });
  assertEquals(anon.sent.length, 0);
  assertEquals(user.sent.length, 1);
  removeSocket(null, anon.ws);
  removeSocket("u-1", user.ws);
});

test("[connections] user and role fan-out reach only their audience", () => {
  const owner = fakeSocket();
  const other = fakeSocket();
  const compliance = fakeSocket();
  addUserSocket("owner", owner.ws, "trader");
  addUserSocket("other", other.ws, "trader");
  addUserSocket("c-1", compliance.ws, "compliance");
  broadcastToUser("owner", { event: "orderEvent" });
  broadcastToRoles(["compliance", "admin"], { event: "orderEvent" });
  assertEquals([owner.sent.length, other.sent.length, compliance.sent.length], [1, 0, 1]);
  removeSocket("owner", owner.ws);
  removeSocket("other", other.ws);
  removeSocket("c-1", compliance.ws);
});
