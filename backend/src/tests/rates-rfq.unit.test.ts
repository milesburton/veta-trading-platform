import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { RatesProduct } from "../rfq/rates-products.ts";
import {
  answerCounter,
  counter,
  createRfq,
  declineAsDesk,
  DESK_ID,
  execute,
  type NewRfq,
  panelProblem,
  pass,
  quoteAsDesk,
  type RatesRfq,
  type Rng,
  tick,
  viewFor,
} from "../rfq/rates-rfq.ts";

const PAYER: RatesProduct = {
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

/** 0.5 every time: dealers quote, no last look, no drift, latency at the midpoint. */
const steady: Rng = () => 0.5;
const always =
  (n: number): Rng =>
  () =>
    n;

function newRfq(over: Partial<NewRfq> = {}): RatesRfq {
  return createRfq(
    {
      rfqId: "RR1",
      product: PAYER,
      description: "1y5y payer",
      basis: "premium",
      unit: "bp",
      panel: ["NBM", "CWY", "FNW"],
      requesterId: "alice",
      requesterRole: "trader",
      deltaHedge: false,
      ttlSeconds: 45,
      mid: 250,
      width: 8,
      ...over,
    },
    0,
    steady
  );
}

/** Ticks until every simulated dealer has quoted. */
const quoted = (rfq: RatesRfq, at = 6_000): RatesRfq => tick(rfq, at, steady);

test("panel must be 1 to 5 known dealers, no repeats, and no desk on its own RFQ", () => {
  assertEquals(panelProblem([], "trader"), "panel must list 1 to 5 dealers");
  assertEquals(
    panelProblem(["NBM", "CWY", "MRD", "HPS", "FNW", "VETA"], "external-client"),
    "panel must list 1 to 5 dealers"
  );
  assertEquals(panelProblem(["NBM", "NBM"], "trader"), "panel must not repeat a dealer");
  assertEquals(panelProblem(["ZZZ"], "trader"), "panel has an unknown dealer");
  assertEquals(panelProblem(["VETA"], "trader"), "the VETA desk cannot quote its own RFQ");
  assertEquals(panelProblem(["VETA", "NBM"], "external-client"), null);
});

test("dealers quote two-ways around the mid after their latency, tighter dealers tighter", () => {
  const rfq = newRfq();
  assertEquals(
    rfq.quotes.map((q) => q.status),
    ["PENDING", "PENDING", "PENDING"]
  );
  assertEquals(rfq.events[0].kind, "SENT");
  const early = tick(rfq, 500, steady);
  assertEquals(
    early.quotes.map((q) => q.status),
    ["PENDING", "PENDING", "PENDING"]
  );
  const live = quoted(rfq);
  assert(live.quotes.every((q) => q.status === "QUOTED" && Number(q.bid) < Number(q.offer)));
  const spread = (id: string) => {
    const q = live.quotes.find((x) => x.dealerId === id);
    return Number(q?.offer) - Number(q?.bid);
  };
  assert(spread("NBM") < spread("CWY") && spread("CWY") < spread("FNW"));
  assertEquals(spread("CWY"), 8);
});

test("a dealer that misses its response rate declines", () => {
  const live = tick(newRfq(), 6_000, always(0.99));
  assertEquals(
    live.quotes.map((q) => q.status),
    ["DECLINED", "DECLINED", "DECLINED"]
  );
});

test("lifting the offer fills there, the others are done away, and the cover is recorded", () => {
  const live = quoted(newRfq());
  const nbm = live.quotes[0];
  const out = execute(live, "NBM", "buy", "alice", 6_100, steady);
  assertEquals(out.error, undefined);
  assertEquals(out.fill?.level, nbm.offer);
  assertEquals(out.rfq.state, "EXECUTED");
  assertEquals(
    out.rfq.quotes.map((q) => q.status),
    ["DONE", "DONE_AWAY", "DONE_AWAY"]
  );
  const others = live.quotes.slice(1).map((q) => Number(q.offer));
  assertEquals(out.rfq.cover, Math.min(...others));
  assertEquals(out.rfq.events.at(-1)?.detail, `Lifted Northbridge Markets at ${nbm.offer}`);
});

test("hitting the bid sells at the bid", () => {
  const live = quoted(newRfq());
  const out = execute(live, "CWY", "sell", "alice", 6_100, steady);
  assertEquals(out.fill?.side, "sell");
  assertEquals(out.fill?.level, live.quotes[1].bid);
});

test("last look and stale quotes reject the trade and the dealer re-quotes", () => {
  const live = quoted(newRfq());
  const look = execute(live, "FNW", "buy", "alice", 6_100, always(0.01));
  assertEquals([look.error, look.rfq.state], ["dealer declined on last look", "QUOTING"]);
  assertEquals(look.rfq.events.at(-1)?.kind, "LAST_LOOK");
  assertEquals(look.rfq.quotes[2].nextAt, 6_100);
  const stale = execute(live, "NBM", "buy", "alice", 12_500, steady);
  assertEquals(stale.error, "quote was stale");
});

test("only the requester can trade, and only on the disclosed side", () => {
  const live = quoted(newRfq({ side: "buy" }));
  assertEquals(
    execute(live, "NBM", "buy", "bob", 6_100, steady).error,
    "only the requester can do that"
  );
  assertEquals(execute(live, "NBM", "sell", "alice", 6_100, steady).error, "RFQ was sent to buy");
  assertEquals(
    execute(live, "MRD", "buy", "alice", 6_100, steady).error,
    "that dealer has no live quote"
  );
});

test("disclosing a side shades the quotes against the requester", () => {
  const two = quoted(newRfq()).quotes[0];
  const buy = quoted(newRfq({ side: "buy" })).quotes[0];
  assert(Number(buy.offer) > Number(two.offer));
});

test("a simulated dealer meets a counter close to its level and rejects one far away", () => {
  const live = quoted(newRfq());
  const q = live.quotes[1];
  const near = counter(live, "CWY", "buy", Number(q.offer) - 1, "alice", 6_100);
  assertEquals([near.error, near.fill?.level], [undefined, Number(q.offer) - 1]);
  const far = counter(live, "CWY", "buy", Number(q.bid), "alice", 6_100);
  assertEquals([far.error, far.rfq.state], ["counter rejected", "QUOTING"]);
  assertEquals(
    counter(live, "CWY", "buy", Number.NaN, "alice", 6_100).error,
    "level must be a number"
  );
});

test("passing closes the RFQ and nothing is done", () => {
  const out = pass(quoted(newRfq()), "alice", 6_100);
  assertEquals(out.rfq.state, "PASSED");
  assert(out.rfq.quotes.every((q) => q.status === "NOT_DONE"));
  assertEquals(pass(out.rfq, "alice", 6_200).error, "RFQ is PASSED");
});

test("an RFQ expires at its deadline and further actions fail", () => {
  const out = tick(quoted(newRfq()), 45_000, steady);
  assertEquals(out.state, "EXPIRED");
  assert(out.quotes.every((q) => q.status === "NOT_DONE"));
  assertEquals(execute(out, "NBM", "buy", "alice", 45_100, steady).error, "RFQ is EXPIRED");
});

const clientRfq = () =>
  quoted(
    newRfq({ requesterId: "client-1", requesterRole: "external-client", panel: ["VETA", "NBM"] })
  );

test("the desk quotes by hand, its quotes are firm, and the desk answers counters", () => {
  const rfq = clientRfq();
  assertEquals(rfq.quotes[0].status, "PENDING");
  assertEquals(
    quoteAsDesk(rfq, { bid: 5, offer: 4 }, "dana", 6_100).error,
    "bid and offer must be numbers with bid below offer"
  );
  const desk = quoteAsDesk(rfq, { bid: 246, offer: 254 }, "dana", 6_100).rfq;
  assertEquals([desk.quotes[0].status, desk.quotes[0].quotedBy], ["QUOTED", "dana"]);
  const lifted = execute(desk, DESK_ID, "buy", "client-1", 30_000, always(0));
  assertEquals([lifted.error, lifted.fill?.level], [undefined, 254]);

  const countered = counter(desk, DESK_ID, "buy", 251, "client-1", 6_200).rfq;
  assertEquals(countered.quotes[0].status, "COUNTERED");
  const rejected = answerCounter(countered, false, "dana", 6_300).rfq;
  assertEquals(rejected.quotes[0].status, "QUOTED");
  assertEquals(answerCounter(rejected, true, "dana", 6_400).error, "no counter to answer");
  const accepted = answerCounter(countered, true, "dana", 6_300);
  assertEquals([accepted.fill?.level, accepted.rfq.state], [251, "EXECUTED"]);
});

test("a declined desk can no longer quote", () => {
  const declined = declineAsDesk(clientRfq(), 6_100).rfq;
  assertEquals(declined.quotes[0].status, "DECLINED");
  assertEquals(
    quoteAsDesk(declined, { bid: 1, offer: 2 }, "dana", 6_200).error,
    "the VETA desk is not on this RFQ"
  );
});

test("a client sees only its own RFQs; the desk sees only its own quote unless it won", () => {
  const rfq = clientRfq();
  assertEquals(viewFor(rfq, { id: "client-2", role: "external-client" }), null);
  assertEquals(viewFor(rfq, { id: "client-1", role: "external-client" })?.quotes.length, 2);
  const deskView = viewFor(rfq, { id: "dana", role: "trader" });
  assertEquals(
    deskView?.quotes.map((q) => q.dealerId),
    [DESK_ID]
  );

  const away = execute(rfq, "NBM", "buy", "client-1", 6_100, steady).rfq;
  const awayView = viewFor(away, { id: "dana", role: "trader" });
  assertEquals(
    [awayView?.fill, awayView?.cover, awayView?.quotes[0].status],
    [undefined, undefined, "DONE_AWAY"]
  );
  assert(awayView?.events.every((e) => e.dealerId === undefined || e.dealerId === DESK_ID));
  assertEquals(viewFor(away, { id: "root", role: "admin" })?.fill?.dealerId, "NBM");

  const internal = newRfq();
  assertEquals(viewFor(internal, { id: "client-1", role: "external-client" }), null);
  assertEquals(viewFor(internal, { id: "bob", role: "trader" }), internal);
  const noDesk = quoted(newRfq({ requesterId: "client-1", requesterRole: "external-client" }));
  assertEquals(viewFor(noDesk, { id: "dana", role: "trader" }), null);
});
