import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  type ChatMessage,
  type Conversation,
  chain,
  directId,
  filterFrom,
  GENESIS,
  matches,
  newConversationProblem,
  type NewMessage,
  parseQuote,
  receiptsFor,
  toCsv,
  unreadCount,
  verifyChain,
} from "../rfq/chat.ts";
import { directoryFor } from "../user-service/directory.ts";

const msg = (n: number, over: Partial<NewMessage> = {}): NewMessage => ({
  messageId: `CM${n}`,
  conversationId: "GRP1",
  senderId: n % 2 ? "alice" : "client-1",
  senderName: n % 2 ? "Alice Trader" : "Pat Client",
  senderRole: n % 2 ? "trader" : "external-client",
  kind: "text",
  body: `message ${n}`,
  sentAt: 1_000 * n,
  ...over,
});

const thread = (n: number): ChatMessage[] =>
  Array.from({ length: n }, (_, i) => i + 1).reduce<ChatMessage[]>(
    (all, i) => [...all, chain(all.at(-1), msg(i))],
    []
  );

test("messages chain: seq counts up and each hash covers the one before", () => {
  const [a, b] = thread(2);
  assertEquals([a.seq, a.prevHash, b.seq, b.prevHash], [1, GENESIS, 2, a.hash]);
  assertEquals(a.hash.length, 64);
  assertEquals(verifyChain(thread(5)), []);
});

test("verification finds an edited, reordered or missing message", () => {
  const t = thread(4);
  const edited = t.map((m) => (m.seq === 2 ? { ...m, body: "I never said that" } : m));
  assertEquals(
    verifyChain(edited).map((b) => [b.seq, b.problem]),
    [[2, "content does not match its hash"]]
  );
  const gap = [t[0], t[2], t[3]];
  assertEquals(verifyChain(gap)[0], { conversationId: "GRP1", seq: 3, problem: "sequence gap" });
  const rehashed = edited.map((m) => (m.seq === 2 ? chain(t[0], { ...msg(2), body: "x" }) : m));
  assertEquals(verifyChain(rehashed)[0].problem, "previous hash does not match");
});

test("new conversations: direct needs one person, clients need the desk", () => {
  const alice = { id: "alice", name: "Alice", role: "trader" };
  const pat = { id: "client-1", name: "Pat", role: "external-client" };
  const client = { id: "client-2", name: "Sam", role: "external-client" };
  assertEquals(newConversationProblem("channel", [alice], pat), "kind must be direct or group");
  assertEquals(newConversationProblem("group", [], alice), "add at least one person");
  assertEquals(
    newConversationProblem("direct", [pat, client], alice),
    "a direct conversation has one other person"
  );
  assertEquals(
    newConversationProblem("direct", [client], pat),
    "a client conversation needs someone from the desk"
  );
  assertEquals(newConversationProblem("direct", [alice], pat), null);
  assertEquals(newConversationProblem("group", [pat, client], alice), null);
  assertEquals(directId("zoe", "alice"), directId("alice", "zoe"));
});

test("unread counts skip your own messages; receipts show each other member's read point", () => {
  const t = thread(5);
  assertEquals(unreadCount(t, "alice", 0), 2);
  assertEquals(unreadCount(t, "alice", 4), 0);
  const c = {
    members: [
      { id: "alice", name: "Alice", role: "trader" },
      { id: "client-1", name: "Pat", role: "external-client" },
    ],
  } as Conversation;
  assertEquals(receiptsFor(c, { "client-1": 3 }, "alice"), [
    { id: "client-1", name: "Pat", seq: 3 },
  ]);
});

test("recognises swaption, straddle, cap, floor and swap requests", () => {
  const payer = parseQuote("1y5y payer 100m vs 4.00?");
  assertEquals(payer?.product, {
    type: "option",
    index: "SOFR",
    settlement: "physical",
    option: {
      instrument: "swaption",
      side: "payer",
      expiryYears: 1,
      tenorYears: 5,
      strike: 0.04,
      notional: 100_000_000,
      vol: 0.2,
    },
  });
  const rec = parseQuote(
    "can I get a px on GBP 3m10y receivers 250mm @ 3.75 85bp vol, looking to buy"
  );
  assert(rec?.product.type === "option");
  if (rec?.product.type === "option") {
    assertEquals(
      [rec.product.index, rec.product.option.side, rec.product.option.expiryYears],
      ["SONIA", "receiver", 0.25]
    );
    assertEquals(
      [rec.product.option.notional, rec.product.option.strike, rec.product.option.vol],
      [250_000_000, 0.0375, 0.0085]
    );
    assertEquals(rec.product.option.volType, "normal");
  }
  assertEquals(rec?.side, "buy");
  assertEquals(parseQuote("EUR 2y10y straddle 50m")?.product.type, "strategy");
  const cap = parseQuote("5y cap k 4.5 25v 75m");
  assert(cap?.product.type === "option" && cap.product.option.instrument === "cap");
  const swap = parseQuote("receive 10y SONIA 200m at 4.1");
  assert(swap?.product.type === "irs");
  if (swap?.product.type === "irs") {
    assertEquals(
      [swap.product.swap.direction, swap.product.swap.tenorYears, swap.product.swap.fixedRate],
      ["receive-fixed", 10, 0.041]
    );
  }
});

test("ordinary chat is not a price request", () => {
  assertEquals(parseQuote("morning, how was the weekend?"), null);
  assertEquals(parseQuote("payer looks rich today"), null);
  assertEquals(parseQuote("let me check and come back"), null);
});

test("compliance search filters by text, sender, conversation and time", () => {
  const t = thread(6);
  const f = filterFrom(new URLSearchParams("q=MESSAGE 3&from=1000&to=9000"));
  assertEquals(
    t.filter((m) => matches(m, f)).map((m) => m.seq),
    [3]
  );
  assertEquals(
    t.filter((m) => matches(m, filterFrom(new URLSearchParams("userId=client-1")))).length,
    3
  );
  assertEquals(filterFrom(new URLSearchParams("limit=999999")).limit, 5_000);
  assertEquals(filterFrom(new URLSearchParams("from=abc")).from, undefined);
});

test("the export has one row per message with participants and hash, quoted where needed", () => {
  const [m] = thread(1).map((x) => ({ ...x, body: 'he said "4.00, done"\nok' }));
  const c = { title: "Rates", members: [{ id: "alice" }, { id: "client-1" }] } as Conversation;
  const csv = toCsv([m], new Map([["GRP1", c]]));
  const [header, row] = csv.split("\n");
  assert(header.startsWith("sent_at_utc,conversation_id,conversation,participants,seq"));
  assert(
    row.startsWith(
      "1970-01-01T00:00:01.000Z,GRP1,Rates,alice client-1,1,CM1,alice,Alice Trader,trader,text,"
    )
  );
  assert(csv.includes('"he said ""4.00, done""\nok"'));
  assert(csv.trimEnd().endsWith(m.hash));
});

test("the directory hides the caller, and clients see only the desk", () => {
  const users = [
    { id: "alice", name: "Alice", role: "trader", firm: null },
    { id: "sam", name: "Sam", role: "sales", firm: null },
    { id: "c1", name: "Pat", role: "external-client", firm: "Harbourside Pensions" },
    { id: "c2", name: "Lee", role: "external-client", firm: "Northgate Asset Management" },
    { id: "ops", name: "Ops", role: "oncall", firm: null },
  ];
  assertEquals(
    directoryFor({ id: "c1", role: "external-client" }, users).map((u) => u.id),
    ["alice", "sam"]
  );
  assertEquals(
    directoryFor({ id: "alice", role: "trader" }, users).map((u) => u.id),
    ["sam", "c1", "c2", "ops"]
  );
});
