import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { createChat } from "../rfq/chat-routes.ts";
import { createInMemoryChatStore } from "../rfq/chat-store.ts";
import type { RatesTrade } from "../rfq/rates-book.ts";
import { createRfqDesk } from "../rfq/rates-rfq-desk.ts";
import type { RatesRfq } from "../rfq/rates-rfq.ts";
import { createInMemoryRfqStore } from "../rfq/rfq-store.ts";
import { inProcessPricer } from "./rates-test-pricer.ts";

const ALICE = { actorId: "alice", actorRole: "trader", actorName: "Alice Trader" };
const BOB = { actorId: "bob", actorRole: "sales", actorName: "Bob Sales" };
const PAT = { actorId: "client-1", actorRole: "external-client", actorName: "Pat Client" };
const COMPLIANCE = { actorId: "cara", actorRole: "compliance", actorName: "Cara Compliance" };
const member = (a: typeof ALICE) => ({ id: a.actorId, name: a.actorName, role: a.actorRole });
const qs = (a: typeof ALICE) =>
  `actorId=${a.actorId}&actorRole=${a.actorRole}&actorName=${a.actorName}`;

const PAYER = {
  type: "option",
  index: "SOFR",
  option: {
    instrument: "swaption",
    side: "payer",
    expiryYears: 1,
    tenorYears: 5,
    strike: 0.04,
    vol: 0.2,
    notional: 100_000_000,
  },
};

function harness() {
  let clock = 1_000_000;
  let seq = 0;
  const store = createInMemoryChatStore();
  const rfqs = createInMemoryRfqStore<RatesRfq>();
  const desk = createRfqDesk({
    store: rfqs,
    trades: createInMemoryRfqStore<RatesTrade>(),
    pricer: inProcessPricer,
    nextRfqId: () => `RR${++seq}`,
    nextTradeId: () => `RT${++seq}`,
    now: () => clock,
    rng: () => 0.5,
  });
  const chat = createChat({ store, desk, now: () => clock, nextId: (p) => `${p}${++seq}` });
  async function call(method: string, path: string, body?: unknown) {
    const url = new URL(`http://rfq${path}`);
    const req = new Request(url, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const res = await chat.handle(req, url);
    const text = res ? await res.text() : "";
    return {
      status: res?.status,
      headers: res?.headers,
      text,
      body: text.startsWith("{") ? JSON.parse(text) : null,
    };
  }
  const advance = async (ms: number) => {
    clock += ms;
    await desk.tick();
  };
  return { call, store, desk, advance, rfqs };
}

async function dm(h: ReturnType<typeof harness>) {
  const res = await h.call("POST", "/chat/conversations", {
    kind: "direct",
    members: [member(PAT)],
    ...ALICE,
  });
  return res.body.conversationId as string;
}

test("a direct conversation is found again rather than duplicated", async () => {
  const h = harness();
  const first = await h.call("POST", "/chat/conversations", {
    kind: "direct",
    members: [member(PAT)],
    ...ALICE,
  });
  assertEquals(
    [first.status, first.body.conversationId, first.body.title],
    [201, "DM-alice--client-1", "Alice Trader, Pat Client"]
  );
  const again = await h.call("POST", "/chat/conversations", {
    kind: "direct",
    members: [member(ALICE)],
    ...PAT,
  });
  assertEquals([again.status, again.body.conversationId], [200, "DM-alice--client-1"]);
  const bad = await h.call("POST", "/chat/conversations", {
    kind: "direct",
    members: [],
    ...ALICE,
  });
  assertEquals([bad.status, bad.body.error], [400, "add at least one person"]);
});

test("members exchange messages; others cannot read or post", async () => {
  const h = harness();
  const id = await dm(h);
  const sent = await h.call("POST", `/chat/conversations/${id}/messages`, {
    body: "morning Pat",
    ...ALICE,
  });
  assertEquals([sent.status, sent.body.seq, sent.body.kind], [201, 1, "text"]);
  await h.call("POST", `/chat/conversations/${id}/messages`, { body: "morning", ...PAT });
  const read = await h.call("GET", `/chat/conversations/${id}/messages?${qs(PAT)}`);
  assertEquals(
    read.body.messages.map((m: { body: string }) => m.body),
    ["morning Pat", "morning"]
  );
  const after = await h.call("GET", `/chat/conversations/${id}/messages?after=1&${qs(PAT)}`);
  assertEquals(after.body.messages.length, 1);
  assertEquals((await h.call("GET", `/chat/conversations/${id}/messages?${qs(BOB)}`)).status, 404);
  assertEquals(
    (await h.call("POST", `/chat/conversations/${id}/messages`, { body: "hi", ...BOB })).status,
    404
  );
  assertEquals(
    (await h.call("POST", `/chat/conversations/${id}/messages`, { body: " ", ...ALICE })).body
      .error,
    "message is empty"
  );
});

test("the list shows unread counts, the last message and who is online; reads clear unread", async () => {
  const h = harness();
  const id = await dm(h);
  await h.call("POST", `/chat/conversations/${id}/messages`, { body: "one", ...ALICE });
  await h.call("POST", `/chat/conversations/${id}/messages`, { body: "two", ...ALICE });
  const list = await h.call("GET", `/chat/conversations?${qs(PAT)}`);
  const [row] = list.body.conversations;
  assertEquals(
    [row.unread, row.last.body, row.online.alice, row.online["client-1"]],
    [2, "two", true, true]
  );
  await h.call("POST", `/chat/conversations/${id}/read`, { seq: 2, ...PAT });
  assertEquals(
    (await h.call("GET", `/chat/conversations?${qs(PAT)}`)).body.conversations[0].unread,
    0
  );
  const receipts = (await h.call("GET", `/chat/conversations/${id}/messages?${qs(ALICE)}`)).body
    .receipts;
  assertEquals(receipts, [{ id: "client-1", name: "Pat Client", seq: 2 }]);
  assertEquals((await h.call("GET", `/chat/conversations?${qs(BOB)}`)).body.conversations, []);
});

test("a price in a message is recognised and turns into an RFQ to the client's panel", async () => {
  const h = harness();
  const id = await dm(h);
  const q = await h.call("POST", `/chat/conversations/${id}/messages`, {
    body: "can I get 1y5y payer 100m vs 4.00?",
    ...PAT,
  });
  assertEquals(
    [q.body.kind, q.body.quote.description],
    ["quote", "USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m"]
  );
  const rfq = await h.call("POST", `/chat/conversations/${id}/messages/1/rfq`, PAT);
  assertEquals([rfq.status, rfq.body.requesterId], [201, "client-1"]);
  assertEquals(
    rfq.body.quotes.map((x: { dealerId: string }) => x.dealerId),
    ["VETA", "NBM", "CWY"]
  );
  const thread = (await h.call("GET", `/chat/conversations/${id}/messages?${qs(ALICE)}`)).body
    .messages;
  assertEquals([thread[1].kind, thread[1].rfqId], ["system", rfq.body.rfqId]);
  assert(thread[1].body.startsWith("Pat Client sent RFQ"));
  const plain = await h.call("POST", `/chat/conversations/${id}/messages`, {
    body: "thanks",
    ...PAT,
  });
  assertEquals(plain.body.kind, "text");
  assertEquals((await h.call("POST", `/chat/conversations/${id}/messages/3/rfq`, PAT)).status, 404);
});

test("only the desk posts axes; a client asks for a price on one and takes the other side", async () => {
  const h = harness();
  const id = await dm(h);
  const axe = {
    product: PAYER,
    side: "sell",
    size: "up to 250m",
    level: "4.00 strike",
    note: "axed",
  };
  assertEquals(
    (await h.call("POST", `/chat/conversations/${id}/messages`, { kind: "axe", axe, ...PAT })).body
      .error,
    "only the desk can post axes"
  );
  const bad = await h.call("POST", `/chat/conversations/${id}/messages`, {
    kind: "axe",
    axe: { ...axe, side: "x" },
    ...ALICE,
  });
  assertEquals(bad.body.error, "side must be buy or sell");
  const posted = await h.call("POST", `/chat/conversations/${id}/messages`, {
    kind: "axe",
    axe,
    ...ALICE,
  });
  assertEquals(
    [posted.body.kind, posted.body.axe.size, posted.body.body],
    [
      "axe",
      "up to 250m",
      "Axe: we sell USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m",
    ]
  );
  const rfq = await h.call("POST", `/chat/conversations/${id}/messages/1/rfq`, PAT);
  assertEquals([rfq.status, rfq.body.side], [201, "buy"]);
});

test("an RFQ thread joins the client and whoever on the desk opens it", async () => {
  const h = harness();
  const sent = await h.desk.submit({
    product: PAYER,
    basis: "premium",
    panel: ["VETA", "NBM"],
    actorId: "client-1",
    actorRole: "external-client",
  });
  assert(typeof sent !== "string");
  const rfqId = (sent as RatesRfq).rfqId;
  const opened = await h.call("POST", `/chat/rfq/${rfqId}`, ALICE);
  assertEquals(
    [opened.status, opened.body.kind, opened.body.members.map((m: { id: string }) => m.id)],
    [200, "rfq", ["client-1", "alice"]]
  );
  const bobJoins = await h.call("POST", `/chat/rfq/${rfqId}`, BOB);
  assertEquals(bobJoins.body.members.length, 3);
  await h.call("POST", `/chat/conversations/RFQ-${rfqId}/messages`, {
    body: "we can show you 245/251",
    ...ALICE,
  });
  const seen = await h.call("GET", `/chat/conversations/RFQ-${rfqId}/messages?${qs(PAT)}`);
  assertEquals(seen.body.messages[0].body, "we can show you 245/251");
  const other = await h.call("POST", `/chat/rfq/${rfqId}`, {
    actorId: "client-2",
    actorRole: "external-client",
    actorName: "Lee",
  });
  assertEquals(other.status, 404);
  const internal = await h.desk.submit({
    product: PAYER,
    basis: "premium",
    panel: ["NBM"],
    ...ALICE,
  });
  assertEquals(
    (await h.call("POST", `/chat/rfq/${(internal as RatesRfq).rfqId}`, ALICE)).status,
    404
  );
});

test("compliance searches, exports and verifies every conversation; others cannot", async () => {
  const h = harness();
  const id = await dm(h);
  await h.call("POST", `/chat/conversations/${id}/messages`, {
    body: "keep this between us",
    ...ALICE,
  });
  await h.call("POST", `/chat/conversations/${id}/messages`, { body: "ok", ...PAT });
  assertEquals(
    (await h.call("GET", `/chat/compliance/messages?q=between&${qs(ALICE)}`)).status,
    403
  );
  const found = await h.call("GET", `/chat/compliance/messages?q=between&${qs(COMPLIANCE)}`);
  assertEquals(
    [found.body.messages.length, found.body.titles[id]],
    [1, "Alice Trader, Pat Client"]
  );
  const csv = await h.call("GET", `/chat/compliance/export?${qs(COMPLIANCE)}`);
  assertEquals(csv.headers?.get("Content-Type"), "text/csv; charset=utf-8");
  assert(csv.headers?.get("Content-Disposition")?.includes("veta-chat-1970-01-01.csv"));
  assertEquals(csv.text.trim().split("\n").length, 3);
  const verified = await h.call("GET", `/chat/compliance/verify?${qs(COMPLIANCE)}`);
  assertEquals(
    [verified.body.conversations, verified.body.messages, verified.body.breaks],
    [1, 2, []]
  );
});

test("unknown paths fall through and bad bodies are rejected", async () => {
  const h = harness();
  assertEquals((await h.call("GET", "/chat/nope")).status, undefined);
  const url = new URL("http://rfq/chat/conversations");
  const res = await createChat({
    store: h.store,
    desk: h.desk,
    now: () => 0,
    nextId: (p) => p,
  }).handle(new Request(url, { method: "POST", body: "{" }), url);
  assertEquals(res?.status, 400);
});
