/**
 * Multi-dealer RFQ for rates products: a requester asks a panel of dealers for two-way
 * quotes on one product, then hits, lifts, counters or passes before the RFQ expires.
 * Simulated dealers quote off a reference mid with their own width and skew, re-quote as
 * the market drifts, and keep a last look. The VETA desk quotes by hand.
 * State changes are pure: every function takes the RFQ and returns the next one.
 * See platform/rates-rfq in the docs.
 */

import type { RatesProduct, TradeSide } from "./rates-products.ts";

export type QuoteBasis = "premium" | "black-vol" | "normal-vol" | "rate";

export interface DealerProfile {
  id: string;
  name: string;
  width: number; // multiple of the basis's standard width
  responseRate: number; // chance of quoting at all
  latencyMs: [number, number]; // time to the first quote
  refreshMs: [number, number]; // time between re-quotes
  lastLookRate: number; // chance of rejecting a hit or lift
  human?: boolean;
}

export const DESK_ID = "VETA";

export const RATES_DEALERS: DealerProfile[] = [
  {
    id: "NBM",
    name: "Northbridge Markets",
    width: 0.8,
    responseRate: 0.97,
    latencyMs: [600, 2_000],
    refreshMs: [2_000, 4_000],
    lastLookRate: 0.02,
  },
  {
    id: "CWY",
    name: "Calder & Wynn",
    width: 1,
    responseRate: 0.95,
    latencyMs: [800, 2_500],
    refreshMs: [2_500, 5_000],
    lastLookRate: 0.03,
  },
  {
    id: "MRD",
    name: "Meridian Rates",
    width: 0.9,
    responseRate: 0.92,
    latencyMs: [1_000, 3_000],
    refreshMs: [2_000, 4_500],
    lastLookRate: 0.04,
  },
  {
    id: "HPS",
    name: "Harbour Point Securities",
    width: 1.2,
    responseRate: 0.9,
    latencyMs: [1_500, 4_000],
    refreshMs: [3_000, 6_000],
    lastLookRate: 0.05,
  },
  {
    id: "FNW",
    name: "Fenwick Capital",
    width: 1.4,
    responseRate: 0.85,
    latencyMs: [2_000, 5_000],
    refreshMs: [3_000, 6_000],
    lastLookRate: 0.08,
  },
  {
    id: DESK_ID,
    name: "VETA Rates Desk",
    width: 1,
    responseRate: 1,
    latencyMs: [0, 0],
    refreshMs: [0, 0],
    lastLookRate: 0,
    human: true,
  },
];

const DEALERS = new Map(RATES_DEALERS.map((d) => [d.id, d]));

export type RfqState = "QUOTING" | "EXECUTED" | "PASSED" | "EXPIRED";
export type QuoteStatus =
  | "PENDING"
  | "QUOTED"
  | "DECLINED"
  | "COUNTERED"
  | "DONE"
  | "DONE_AWAY"
  | "NOT_DONE";

export interface Counter {
  side: TradeSide;
  level: number;
  at: number;
}

export interface DealerQuote {
  dealerId: string;
  dealerName: string;
  human: boolean;
  status: QuoteStatus;
  bid?: number;
  offer?: number;
  quotedAt?: number;
  quotedBy?: string; // desk user, for the VETA desk
  hedge?: boolean; // desk: book the delta hedge if it wins
  nextAt: number; // when a simulated dealer next acts
  skew: number; // -1 (axed to sell) to 1 (axed to buy)
  counter?: Counter;
  note?: string;
}

export interface RfqEvent {
  at: number;
  kind: string;
  dealerId?: string;
  detail: string;
}

export interface Fill {
  dealerId: string;
  dealerName: string;
  side: TradeSide; // the requester's side
  level: number;
  at: number;
  tradeIds?: string[];
}

export interface RatesRfq {
  rfqId: string;
  state: RfqState;
  product: RatesProduct;
  description: string;
  side?: TradeSide; // undisclosed when absent
  basis: QuoteBasis;
  unit: string;
  requesterId: string;
  requesterRole: string;
  deltaHedge: boolean;
  createdAt: number;
  expiresAt: number;
  mid: number; // reference mid in basis units, drifting while the RFQ is live
  width: number; // standard full bid-offer width in basis units, size included
  quotes: DealerQuote[];
  events: RfqEvent[];
  fill?: Fill;
  cover?: number; // next best level on the side that traded
  ts: number;
}

export type Rng = () => number;

const between = (rng: Rng, [lo, hi]: [number, number]): number => lo + rng() * (hi - lo);

/** Roughly normal noise with standard deviation 1. */
const noise = (rng: Rng): number => (rng() + rng() + rng() + rng() - 2) * Math.sqrt(3);

/** Units and tick size per basis. */
export const BASIS_UNITS: Record<QuoteBasis, { unit: string; tick: number }> = {
  premium: { unit: "bp", tick: 0.01 },
  "black-vol": { unit: "% vol", tick: 0.01 },
  "normal-vol": { unit: "bp vol", tick: 0.01 },
  rate: { unit: "%", tick: 0.0001 },
};

const roundTo = (n: number, tick: number): number =>
  Number((Math.round(n / tick) * tick).toFixed(6));

const event = (rfq: RatesRfq, at: number, kind: string, detail: string, dealerId?: string) => ({
  ...rfq,
  ts: at,
  events: [...rfq.events, { at, kind, detail, ...(dealerId ? { dealerId } : {}) }],
});

export interface NewRfq {
  rfqId: string;
  product: RatesProduct;
  description: string;
  side?: TradeSide;
  basis: QuoteBasis;
  unit: string;
  panel: string[];
  requesterId: string;
  requesterRole: string;
  deltaHedge: boolean;
  ttlSeconds: number;
  mid: number;
  width: number;
}

function newQuote(id: string, now: number, rng: Rng): DealerQuote {
  const d = DEALERS.get(id) as DealerProfile;
  return {
    dealerId: d.id,
    dealerName: d.name,
    human: Boolean(d.human),
    status: "PENDING",
    nextAt: now + between(rng, d.latencyMs),
    skew: roundTo(rng() * 2 - 1, 0.01),
  };
}

export function createRfq(req: NewRfq, now: number, rng: Rng): RatesRfq {
  const { panel, ttlSeconds, ...rest } = req;
  const rfq: RatesRfq = {
    ...rest,
    state: "QUOTING",
    createdAt: now,
    expiresAt: now + ttlSeconds * 1_000,
    quotes: panel.map((id) => newQuote(id, now, rng)),
    events: [],
    ts: now,
  };
  return event(rfq, now, "SENT", `RFQ sent to ${panel.length} dealer(s)`);
}

type PanelCheck = [(panel: string[], requesterRole: string) => boolean, string];

const PANEL_CHECKS: PanelCheck[] = [
  [(p) => p.length >= 1 && p.length <= 5, "panel must list 1 to 5 dealers"],
  [(p) => new Set(p).size === p.length, "panel must not repeat a dealer"],
  [(p) => p.every((id) => DEALERS.has(id)), "panel has an unknown dealer"],
  [
    (p, role) => role === "external-client" || !p.includes(DESK_ID),
    "the VETA desk cannot quote its own RFQ",
  ],
];

/** Problems with a panel: 1 to 5 known dealers, no repeats, and no quoting to yourself. */
export function panelProblem(panel: unknown, requesterRole: string): string | null {
  const ids = Array.isArray(panel) ? panel.map(String) : [];
  const failed = PANEL_CHECKS.find(([ok]) => !ok(ids, requesterRole));
  return failed ? failed[1] : null;
}

/** A simulated dealer's two-way around the drifting mid. */
function simLevels(rfq: RatesRfq, q: DealerQuote): { bid: number; offer: number } {
  const d = DEALERS.get(q.dealerId) as DealerProfile;
  const shade = rfq.side === "buy" ? 0.1 : rfq.side === "sell" ? -0.1 : 0;
  const centre = rfq.mid + (q.skew * 0.25 + shade) * rfq.width;
  const half = (rfq.width * d.width) / 2;
  const { tick } = BASIS_UNITS[rfq.basis];
  return { bid: roundTo(centre - half, tick), offer: roundTo(centre + half, tick) };
}

const isLive = (q: DealerQuote): boolean => q.status === "QUOTED" || q.status === "COUNTERED";

const due = (q: DealerQuote, now: number): boolean => !q.human && now >= q.nextAt;

function requote(rfq: RatesRfq, q: DealerQuote, now: number, rng: Rng): DealerQuote {
  const d = DEALERS.get(q.dealerId) as DealerProfile;
  return {
    ...q,
    ...simLevels(rfq, q),
    status: "QUOTED",
    quotedAt: now,
    nextAt: now + between(rng, d.refreshMs),
  };
}

function firstQuote(rfq: RatesRfq, q: DealerQuote, now: number, rng: Rng): DealerQuote {
  const d = DEALERS.get(q.dealerId) as DealerProfile;
  return rng() >= d.responseRate
    ? { ...q, status: "DECLINED", note: "declined to quote" }
    : requote(rfq, q, now, rng);
}

function simStep(rfq: RatesRfq, q: DealerQuote, now: number, rng: Rng): DealerQuote {
  if (!due(q, now)) return q;
  if (q.status === "PENDING") return firstQuote(rfq, q, now, rng);
  return q.status === "QUOTED" ? requote(rfq, q, now, rng) : q;
}

const closeQuotes = (quotes: DealerQuote[], status: QuoteStatus, except?: string) =>
  quotes.map((q) =>
    q.dealerId === except || q.status === "DECLINED" ? q : { ...q, status, counter: undefined }
  );

/** Moves the RFQ on to `now`: expiry, market drift, simulated quotes and re-quotes. */
export function tick(rfq: RatesRfq, now: number, rng: Rng): RatesRfq {
  if (rfq.state !== "QUOTING") return rfq;
  if (now >= rfq.expiresAt) {
    const expired = {
      ...rfq,
      state: "EXPIRED" as const,
      quotes: closeQuotes(rfq.quotes, "NOT_DONE"),
    };
    return event(expired, now, "EXPIRED", "RFQ expired without a trade");
  }
  const drifted = { ...rfq, mid: rfq.mid + noise(rng) * 0.03 * rfq.width };
  return { ...drifted, quotes: rfq.quotes.map((q) => simStep(drifted, q, now, rng)), ts: now };
}

export type Outcome = { rfq: RatesRfq; fill?: Fill; error?: string };

const fail = (rfq: RatesRfq, error: string): Outcome => ({ rfq, error });

/** The level a side trades at: a buyer lifts the offer, a seller hits the bid. */
const levelFor = (q: DealerQuote, side: TradeSide): number =>
  Number(side === "buy" ? q.offer : q.bid);

function cover(rfq: RatesRfq, winner: string, side: TradeSide): number | undefined {
  const others = rfq.quotes
    .filter((q) => q.dealerId !== winner && isLive(q))
    .map((q) => levelFor(q, side));
  if (others.length === 0) return undefined;
  return side === "buy" ? Math.min(...others) : Math.max(...others);
}

function filled(
  rfq: RatesRfq,
  q: DealerQuote,
  side: TradeSide,
  level: number,
  now: number
): Outcome {
  const fill: Fill = { dealerId: q.dealerId, dealerName: q.dealerName, side, level, at: now };
  const quotes = closeQuotes(rfq.quotes, "DONE_AWAY", q.dealerId).map((x) =>
    x.dealerId === q.dealerId ? { ...x, status: "DONE" as const, counter: undefined } : x
  );
  const done = {
    ...rfq,
    state: "EXECUTED" as const,
    quotes,
    fill,
    cover: cover(rfq, q.dealerId, side),
  };
  const verb = side === "buy" ? "Lifted" : "Hit";
  return { rfq: event(done, now, "DONE", `${verb} ${q.dealerName} at ${level}`, q.dealerId), fill };
}

/** Checks shared by hit, lift, counter and pass: a live RFQ, acted on by its requester. */
function requesterProblem(rfq: RatesRfq, actorId: string, now: number): string | null {
  if (rfq.state !== "QUOTING") return `RFQ is ${rfq.state}`;
  if (now >= rfq.expiresAt) return "RFQ has expired";
  return actorId === rfq.requesterId ? null : "only the requester can do that";
}

const sideProblem = (rfq: RatesRfq, side: TradeSide): string | null =>
  rfq.side && rfq.side !== side ? `RFQ was sent to ${rfq.side}` : null;

function quotedBy(rfq: RatesRfq, dealerId: string, side: TradeSide): DealerQuote | string {
  const q = rfq.quotes.find((x) => x.dealerId === dealerId);
  if (q?.status !== "QUOTED") return "that dealer has no live quote";
  return sideProblem(rfq, side) ?? q;
}

/** The quote the requester is acting on, or why it cannot. */
const liveQuote = (
  rfq: RatesRfq,
  dealerId: string,
  side: TradeSide,
  actorId: string,
  now: number
): DealerQuote | string => requesterProblem(rfq, actorId, now) ?? quotedBy(rfq, dealerId, side);

const STALE_MS = 6_000;

/** Why a simulated dealer backs away from a hit or lift; the desk's quotes are firm. */
function lastLook(q: DealerQuote, now: number, rng: Rng): string | null {
  if (q.human) return null;
  if (now - Number(q.quotedAt) > STALE_MS) return "quote was stale";
  const d = DEALERS.get(q.dealerId) as DealerProfile;
  return rng() < d.lastLookRate ? "dealer declined on last look" : null;
}

function lastLooked(rfq: RatesRfq, q: DealerQuote, now: number, reason: string): Outcome {
  const quotes = rfq.quotes.map((x) =>
    x.dealerId === q.dealerId ? { ...x, nextAt: now, note: "last look: rejected" } : x
  );
  return fail(event({ ...rfq, quotes }, now, "LAST_LOOK", reason, q.dealerId), reason);
}

/** Hit or lift a quote. Simulated dealers have a last look; the desk's quotes are firm. */
export function execute(
  rfq: RatesRfq,
  dealerId: string,
  side: TradeSide,
  actorId: string,
  now: number,
  rng: Rng
): Outcome {
  const q = liveQuote(rfq, dealerId, side, actorId, now);
  if (typeof q === "string") return fail(rfq, q);
  const rejected = lastLook(q, now, rng);
  if (rejected) return lastLooked(rfq, q, now, rejected);
  return filled(rfq, q, side, levelFor(q, side), now);
}

const COUNTER_REACH = 0.3; // a simulated dealer meets a counter within 30% of its spread

function simAccepts(q: DealerQuote, c: Counter): boolean {
  const spread = Number(q.offer) - Number(q.bid);
  return c.side === "buy"
    ? c.level >= Number(q.offer) - COUNTER_REACH * spread
    : c.level <= Number(q.bid) + COUNTER_REACH * spread;
}

function counterDesk(rfq: RatesRfq, q: DealerQuote, c: Counter): Outcome {
  const quotes = rfq.quotes.map((x) =>
    x.dealerId === q.dealerId ? { ...x, status: "COUNTERED" as const, counter: c } : x
  );
  return { rfq: { ...rfq, quotes } };
}

function counterSim(rfq: RatesRfq, q: DealerQuote, c: Counter): Outcome {
  if (simAccepts(q, c)) return filled(rfq, q, c.side, c.level, c.at);
  const quotes = rfq.quotes.map((x) =>
    x.dealerId === q.dealerId ? { ...x, note: "counter rejected", nextAt: c.at } : x
  );
  const rejected = event(
    { ...rfq, quotes },
    c.at,
    "COUNTER_REJECTED",
    "Counter rejected",
    q.dealerId
  );
  return fail(rejected, "counter rejected");
}

/** Counter a dealer's quote at `level`. Simulated dealers answer at once, the desk by hand. */
export function counter(
  rfq: RatesRfq,
  dealerId: string,
  side: TradeSide,
  level: number,
  actorId: string,
  now: number
): Outcome {
  const q = Number.isFinite(level)
    ? liveQuote(rfq, dealerId, side, actorId, now)
    : "level must be a number";
  if (typeof q === "string") return fail(rfq, q);
  const sent = event(rfq, now, "COUNTER", `Countered ${q.dealerName} at ${level}`, q.dealerId);
  return (q.human ? counterDesk : counterSim)(sent, q, { side, level, at: now });
}

export function pass(rfq: RatesRfq, actorId: string, now: number): Outcome {
  const problem = requesterProblem(rfq, actorId, now);
  if (problem) return fail(rfq, problem);
  const passed = { ...rfq, state: "PASSED" as const, quotes: closeQuotes(rfq.quotes, "NOT_DONE") };
  return { rfq: event(passed, now, "PASSED", "Requester passed") };
}

const deskQuote = (rfq: RatesRfq): DealerQuote | undefined =>
  rfq.quotes.find((q) => q.dealerId === DESK_ID);

/** The RFQ with the desk's quote replaced by `f` of it. */
const withDesk = (rfq: RatesRfq, f: (q: DealerQuote) => DealerQuote): DealerQuote[] =>
  rfq.quotes.map((q) => (q.dealerId === DESK_ID ? f(q) : q));

const isOpen = (rfq: RatesRfq, now: number): boolean =>
  rfq.state === "QUOTING" && now < rfq.expiresAt;

const deskOn = (rfq: RatesRfq): boolean => (deskQuote(rfq)?.status ?? "DECLINED") !== "DECLINED";

function deskProblem(rfq: RatesRfq, now: number): string | null {
  if (!isOpen(rfq, now)) return `RFQ is ${rfq.state}`;
  return deskOn(rfq) ? null : "the VETA desk is not on this RFQ";
}

export interface DeskQuoteInput {
  bid: number;
  offer: number;
  hedge?: boolean;
}

const validTwoWay = ({ bid, offer }: DeskQuoteInput): boolean =>
  Number.isFinite(bid) && Number.isFinite(offer) && bid < offer;

/** The VETA desk quotes (or re-quotes, which withdraws any counter it had not answered). */
export function quoteAsDesk(
  rfq: RatesRfq,
  input: DeskQuoteInput,
  actorId: string,
  now: number
): Outcome {
  const problem =
    deskProblem(rfq, now) ??
    (validTwoWay(input) ? null : "bid and offer must be numbers with bid below offer");
  if (problem) return fail(rfq, problem);
  const quotes = withDesk(rfq, (q) => ({
    ...q,
    status: "QUOTED",
    bid: input.bid,
    offer: input.offer,
    quotedAt: now,
    quotedBy: actorId,
    hedge: input.hedge !== false,
    counter: undefined,
  }));
  return { rfq: event({ ...rfq, quotes }, now, "QUOTE", `${input.bid} / ${input.offer}`, DESK_ID) };
}

export function declineAsDesk(rfq: RatesRfq, now: number): Outcome {
  const problem = deskProblem(rfq, now);
  if (problem) return fail(rfq, problem);
  const quotes = withDesk(rfq, (q) => ({ ...q, status: "DECLINED", counter: undefined }));
  return { rfq: event({ ...rfq, quotes }, now, "DECLINED", "Desk declined", DESK_ID) };
}

const counterProblem = (q: DealerQuote): string | null =>
  q.status === "COUNTERED" && q.counter ? null : "no counter to answer";

/** The desk answers the requester's counter. */
export function answerCounter(
  rfq: RatesRfq,
  accept: boolean,
  actorId: string,
  now: number
): Outcome {
  const problem = deskProblem(rfq, now) ?? counterProblem(deskQuote(rfq) as DealerQuote);
  if (problem) return fail(rfq, problem);
  const q = deskQuote(rfq) as DealerQuote;
  const c = q.counter as Counter;
  if (accept) return filled(rfq, { ...q, quotedBy: actorId }, c.side, c.level, now);
  const quotes = withDesk(rfq, (x) => ({ ...x, status: "QUOTED", counter: undefined }));
  return {
    rfq: event({ ...rfq, quotes }, now, "COUNTER_REJECTED", "Desk rejected the counter", DESK_ID),
  };
}

export interface Viewer {
  id: string;
  role: string;
}

const isExternal = (role: string): boolean => role === "external-client";

const seesAll = (rfq: RatesRfq, v: Viewer): boolean =>
  v.role === "admin" || v.id === rfq.requesterId;

const deskEvent = (e: RfqEvent): boolean => e.dealerId === undefined || e.dealerId === DESK_ID;

/** The fill and cover, for the desk only when it won. */
const deskResult = (rfq: RatesRfq): Pick<RatesRfq, "fill" | "cover"> =>
  rfq.fill?.dealerId === DESK_ID
    ? { fill: rfq.fill, cover: rfq.cover }
    : { fill: undefined, cover: undefined };

/** A client's RFQ as the desk sees it: its own quote and events, nothing about the others. */
function deskView(rfq: RatesRfq): RatesRfq | null {
  if (!deskQuote(rfq)) return null;
  return {
    ...rfq,
    quotes: rfq.quotes.filter((q) => q.dealerId === DESK_ID),
    events: rfq.events.filter(deskEvent),
    ...deskResult(rfq),
  };
}

/**
 * What a viewer may see. The requester, admins and (for the firm's own RFQs) the desk see it
 * all. On a client's RFQ the desk sees only its own quote, and the cover only if it won.
 */
export function viewFor(rfq: RatesRfq, viewer: Viewer): RatesRfq | null {
  if (seesAll(rfq, viewer)) return rfq;
  if (isExternal(viewer.role)) return null;
  return isExternal(rfq.requesterRole) ? deskView(rfq) : rfq;
}
