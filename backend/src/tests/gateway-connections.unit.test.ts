import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import {
  addAnonymousSocket,
  addUserSocket,
  broadcastAll,
  broadcastToRoles,
  broadcastToUser,
  broadcastVisible,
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

test("[connections] row-level fan-out reaches owner, all-seeing roles and the desk's supervisors", () => {
  const sockets = {
    owner: fakeSocket(),
    peer: fakeSocket(),
    fiHead: fakeSocket(),
    fxHead: fakeSocket(),
    compliance: fakeSocket(),
  };
  addUserSocket("owner", sockets.owner.ws, "trader", 4n);
  addUserSocket("peer", sockets.peer.ws, "trader", 4n);
  addUserSocket("fi-head", sockets.fiHead.ws, "desk-head", 4n);
  addUserSocket("fx-head", sockets.fxHead.ws, "desk-head", 8n);
  addUserSocket("c-1", sockets.compliance.ws, "compliance");
  broadcastVisible({ userId: "owner", visibleTo: 4n, requires: 0n }, { event: "orderEvent" });
  assertEquals(
    Object.values(sockets).map((s) => s.sent.length),
    [1, 0, 1, 0, 1]
  );
  removeSocket("owner", sockets.owner.ws);
  removeSocket("peer", sockets.peer.ws);
  removeSocket("fi-head", sockets.fiHead.ws);
  removeSocket("fx-head", sockets.fxHead.ws);
  removeSocket("c-1", sockets.compliance.ws);
});
