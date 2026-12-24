/**
 * Desk chat between traders, sales and clients: 1:1, group and RFQ threads, axes, and quote
 * messages that become RFQs. Messages are a compliance record: append-only, hash-chained per
 * conversation, searchable and exportable. Pure functions; storage is in chat-store.ts.
 * See platform/desk-chat in the docs.
 */

import { createHash } from "node:crypto";
import type { RatesProduct, TradeSide } from "./rates-products.ts";

export interface Member {
  id: string;
  name: string;
  role: string;
  firm?: string | null;
}

export type ConversationKind = "direct" | "group" | "rfq";

export interface Conversation {
  conversationId: string;
  kind: ConversationKind;
  title: string;
  members: Member[];
  rfqId?: string;
  createdBy: string;
  createdAt: number;
  state: "OPEN";
}

export type MessageKind = "text" | "quote" | "axe" | "system";

/** A dealer's axe or IOI: what it wants to do, shown to clients as a card. */
export interface Axe {
  product: RatesProduct;
  side: TradeSide; // the dealer's side: "buy" means the dealer is a buyer
  description: string;
  size?: string;
  level?: string;
  note?: string;
}

/** A price request recognised in a message, e.g. "1y5y payer 100m vs 4.00?". */
export interface QuoteRequest {
  product: RatesProduct;
  side?: TradeSide;
  description: string;
}

export interface ChatMessage {
  messageId: string;
  conversationId: string;
  seq: number;
  senderId: string;
  senderName: string;
  senderRole: string;
  kind: MessageKind;
  body: string;
  axe?: Axe;
  quote?: QuoteRequest;
  rfqId?: string; // an RFQ this message started
  sentAt: number;
  prevHash: string;
  hash: string;
}

export type NewMessage = Omit<ChatMessage, "seq" | "prevHash" | "hash">;

export const GENESIS = "0".repeat(64);

/** What the first message chains to. */
const ROOT = { seq: 0, hash: GENESIS };

/** What the hash covers: everything that was said, by whom and when, in order. */
const canonical = (m: Omit<ChatMessage, "hash">): string =>
  JSON.stringify([
    m.messageId,
    m.conversationId,
    m.seq,
    m.senderId,
    m.senderName,
    m.senderRole,
    m.kind,
    m.body,
    m.axe ?? null,
    m.quote ?? null,
    m.rfqId ?? null,
    m.sentAt,
    m.prevHash,
  ]);

const hashOf = (m: Omit<ChatMessage, "hash">): string =>
  createHash("sha256").update(canonical(m)).digest("hex");

/** The next message in a conversation, chained to the one before. */
export function chain(prev: ChatMessage | undefined, m: NewMessage): ChatMessage {
  const tip = prev ?? ROOT;
  const linked = { ...m, seq: tip.seq + 1, prevHash: tip.hash };
  return { ...linked, hash: hashOf(linked) };
}

export interface ChainBreak {
  conversationId: string;
  seq: number;
  problem: string;
}

type Tip = { seq: number; hash: string };

const LINK_CHECKS: [(m: ChatMessage, tip: Tip) => boolean, string][] = [
  [(m, tip) => m.seq === tip.seq + 1, "sequence gap"],
  [(m, tip) => m.prevHash === tip.hash, "previous hash does not match"],
  [(m) => hashOf(m) === m.hash, "content does not match its hash"],
];

const linkProblem = (m: ChatMessage, prev: ChatMessage | undefined): string | null =>
  LINK_CHECKS.find(([ok]) => !ok(m, prev ?? ROOT))?.[1] ?? null;

/** Every place a conversation's chain does not hold; messages must be in seq order. */
export function verifyChain(messages: ChatMessage[]): ChainBreak[] {
  return messages.flatMap((m, i) => {
    const problem = linkProblem(m, messages[i - 1]);
    return problem ? [{ conversationId: m.conversationId, seq: m.seq, problem }] : [];
  });
}

export interface Actor {
  id: string;
  name: string;
  role: string;
}

const DESK_ROLES = new Set(["trader", "sales", "desk-head", "admin"]);
const isDesk = (role: string): boolean => DESK_ROLES.has(role);
export const isClient = (role: string): boolean => role === "external-client";
export const isMember = (c: Conversation, userId: string): boolean =>
  c.members.some((m) => m.id === userId);

/** Who may post axes: the desk. */
export const canPostAxe = (role: string): boolean => isDesk(role);

type ConversationCheck = [(kind: unknown, members: Member[], actor: Actor) => boolean, string];

const CONVERSATION_CHECKS: ConversationCheck[] = [
  [(kind) => kind === "direct" || kind === "group", "kind must be direct or group"],
  [(_k, members) => members.length > 0, "add at least one person"],
  [
    (kind, members) => kind !== "direct" || members.length === 1,
    "a direct conversation has one other person",
  ],
  [(_k, members) => members.length <= 20, "a group has at most 20 people"],
  [
    (_k, members, actor) => !isClient(actor.role) || members.some((m) => isDesk(m.role)),
    "a client conversation needs someone from the desk",
  ],
];

/** Problems with a new direct or group conversation. Members come from the directory. */
export const newConversationProblem = (
  kind: unknown,
  members: Member[],
  actor: Actor
): string | null => CONVERSATION_CHECKS.find(([ok]) => !ok(kind, members, actor))?.[1] ?? null;

/** A direct conversation's id is the pair, so starting one again finds the same conversation. */
export const directId = (a: string, b: string): string => `DM-${[a, b].sort().join("--")}`;

export const rfqThreadId = (rfqId: string): string => `RFQ-${rfqId}`;

export const titleFor = (members: Member[], title: unknown): string => {
  if (typeof title === "string" && title.trim()) return title.trim().slice(0, 80);
  return members.map((m) => m.name).join(", ");
};

/** Messages after the reader's last read, not counting the reader's own. */
export const unreadCount = (messages: ChatMessage[], userId: string, lastRead: number): number =>
  messages.filter((m) => m.seq > lastRead && m.senderId !== userId).length;

/** For each other member, the last message they have read: what read receipts show. */
export const receiptsFor = (
  c: Conversation,
  reads: Record<string, number>,
  userId: string
): { id: string; name: string; seq: number }[] =>
  c.members
    .filter((m) => m.id !== userId)
    .map((m) => ({ id: m.id, name: m.name, seq: reads[m.id] ?? 0 }));

const MAX_BODY = 2_000;

export function bodyProblem(body: unknown): string | null {
  if (typeof body !== "string" || body.trim() === "") return "message is empty";
  return body.length > MAX_BODY ? `message is over ${MAX_BODY} characters` : null;
}

/* ── Quote recognition ─────────────────────────────────────────────────────────────── */

const INDEX_WORDS: [RegExp, RatesProduct["index"]][] = [
  [/\b(sonia|gbp|sterling)\b/i, "SONIA"],
  [/(\bestr\b|€str|\beur\b|\beuro\b)/i, "ESTR"],
];

const indexIn = (text: string): RatesProduct["index"] =>
  INDEX_WORDS.find(([re]) => re.test(text))?.[1] ?? "SOFR";

const UNITS: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, mio: 1e6, b: 1e9, bn: 1e9 };

function notionalIn(text: string): number {
  const m = text.match(/\b(\d+(?:\.\d+)?)\s*(k|mm|mio|m|bn|b)\b/i);
  return m ? Number(m[1]) * UNITS[m[2].toLowerCase()] : 100_000_000;
}

/** Percent or bp to a rate, without float noise (4.1 → 0.041). */
const scaled = (n: string, by: number): number => Number((Number(n) / by).toFixed(10));

const years = (n: string, unit: string): number =>
  unit.toLowerCase() === "m" ? Number(n) / 12 : Number(n);

/** "1y5y", "1yx5y", "3m10y", "1y into 5y": an option window. */
function windowIn(text: string): { expiry: number; tenor: number } | null {
  const m = text.match(/\b(\d+)\s*([my])\s*(?:x|×|into|\/)?\s*(\d+)\s*y\b/i);
  return m ? { expiry: years(m[1], m[2]), tenor: Number(m[3]) } : null;
}

/** "5y", "10yr": a swap or cap tenor. */
function tenorIn(text: string): number | null {
  const m = text.match(/\b(\d+)\s*y(?:r|rs|ear|ears)?\b/i);
  return m ? Number(m[1]) : null;
}

/** "vs 4.00", "@ 4", "at 3.75%", "k 4.25": the strike or rate in percent. */
function levelIn(text: string): number | null {
  const m = text.match(/(?:\bvs\.?|@|\bat\b|\bk\b|\bstrike\b)\s*(\d+(?:\.\d+)?)\s*%?/i);
  return m ? scaled(m[1], 100) : null;
}

/** "20v", "20 vol", "85bp vol", "85n": the vol, Black unless given in bp or as normal. */
function volIn(text: string): { vol: number; volType?: "normal" } {
  const normal = text.match(/\b(\d+(?:\.\d+)?)\s*(?:bp\s*vol|bpv|n)\b/i);
  if (normal) return { vol: scaled(normal[1], 10_000), volType: "normal" };
  const black = text.match(/\b(\d+(?:\.\d+)?)\s*(?:v|vol|%\s*vol)\b/i);
  return { vol: black ? scaled(black[1], 100) : 0.2 };
}

const SIDE_WORDS: [RegExp, TradeSide][] = [
  [/\b(buy|buyer|bid for|looking to buy|lift)\b/i, "buy"],
  [/\b(sell|seller|offer|looking to sell|hit)\b/i, "sell"],
];

const sideIn = (text: string): TradeSide | undefined =>
  SIDE_WORDS.find(([re]) => re.test(text))?.[1];

type Shape = "payer" | "receiver" | "straddle" | "cap" | "floor" | "swap";

const SHAPES: [RegExp, Shape][] = [
  [/\bpayers?\b/i, "payer"],
  [/\b(receivers?|rec)\b/i, "receiver"],
  [/\bstraddles?\b/i, "straddle"],
  [/\bcaps?\b/i, "cap"],
  [/\bfloors?\b/i, "floor"],
  [/\b(swap|ois|irs|pay fixed|receive fixed|pay|receive)\b/i, "swap"],
];

const shapeIn = (text: string): Shape | undefined => SHAPES.find(([re]) => re.test(text))?.[1];

interface Parts {
  index: RatesProduct["index"];
  notional: number;
  strike: number;
  vol: { vol: number; volType?: "normal" };
  window: { expiry: number; tenor: number } | null;
  tenor: number | null;
  text: string;
}

const swaption = (p: Parts, side: "payer" | "receiver"): RatesProduct | null =>
  p.window
    ? {
        type: "option",
        index: p.index,
        settlement: "physical",
        option: {
          instrument: "swaption",
          side,
          expiryYears: p.window.expiry,
          tenorYears: p.window.tenor,
          strike: p.strike,
          notional: p.notional,
          ...p.vol,
        },
      }
    : null;

const capFloor = (p: Parts, instrument: "cap" | "floor"): RatesProduct | null =>
  p.tenor
    ? {
        type: "option",
        index: p.index,
        option: {
          instrument,
          tenorYears: p.tenor,
          strike: p.strike,
          notional: p.notional,
          ...p.vol,
        },
      }
    : null;

const PRODUCTS: Record<Shape, (p: Parts) => RatesProduct | null> = {
  payer: (p) => swaption(p, "payer"),
  receiver: (p) => swaption(p, "receiver"),
  straddle: (p) =>
    p.window
      ? {
          type: "strategy",
          index: p.index,
          strategy: {
            family: "swaption",
            strategy: "straddle",
            expiryYears: p.window.expiry,
            tenorYears: p.window.tenor,
            strike: p.strike,
            vol: p.vol.vol,
            notional: p.notional,
          },
        }
      : null,
  cap: (p) => capFloor(p, "cap"),
  floor: (p) => capFloor(p, "floor"),
  swap: (p) =>
    p.tenor
      ? {
          type: "irs",
          index: p.index,
          swap: {
            startYears: 0,
            tenorYears: p.tenor,
            fixedRate: p.strike,
            direction: /\b(receive|rec)\b/i.test(p.text) ? "receive-fixed" : "pay-fixed",
            notional: p.notional,
          },
        }
      : null,
};

/**
 * A rates product in free text, or null. Needs a recognisable shape (payer, receiver, straddle,
 * cap, floor or swap) and its window or tenor; the index defaults to SOFR, the size to 100m, the
 * strike to 4% and the vol to 20% Black.
 */
export function parseQuote(text: string): { product: RatesProduct; side?: TradeSide } | null {
  const shape = shapeIn(text);
  const product = shape ? PRODUCTS[shape](partsOf(text)) : null;
  if (!product) return null;
  const side = sideIn(text);
  return side ? { product, side } : { product };
}

const partsOf = (text: string): Parts => ({
  index: indexIn(text),
  notional: notionalIn(text),
  strike: levelIn(text) ?? 0.04,
  vol: volIn(text),
  window: windowIn(text),
  tenor: tenorIn(text),
  text,
});

/* ── Compliance ────────────────────────────────────────────────────────────────────── */

export interface SearchFilter {
  q?: string;
  userId?: string;
  conversationId?: string;
  from?: number;
  to?: number;
  limit: number;
}

const FILTERS: ((m: ChatMessage, f: SearchFilter) => boolean)[] = [
  (m, f) => !f.q || `${m.body} ${m.senderName}`.toLowerCase().includes(f.q.toLowerCase()),
  (m, f) => !f.userId || m.senderId === f.userId,
  (m, f) => !f.conversationId || m.conversationId === f.conversationId,
  (m, f) => f.from === undefined || m.sentAt >= f.from,
  (m, f) => f.to === undefined || m.sentAt <= f.to,
];

export const matches = (m: ChatMessage, f: SearchFilter): boolean =>
  FILTERS.every((test) => test(m, f));

const numberParam = (v: string | null): number | undefined =>
  v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v);

const textParam = (v: string | null): string | undefined => v?.trim() || undefined;

export function filterFrom(qs: URLSearchParams): SearchFilter {
  return {
    q: textParam(qs.get("q")),
    userId: textParam(qs.get("userId")),
    conversationId: textParam(qs.get("conversationId")),
    from: numberParam(qs.get("from")),
    to: numberParam(qs.get("to")),
    limit: Math.min(numberParam(qs.get("limit")) ?? 200, 5_000),
  };
}

const CSV_COLUMNS: [string, (m: ChatMessage, c: Conversation | undefined) => string][] = [
  ["sent_at_utc", (m) => new Date(m.sentAt).toISOString()],
  ["conversation_id", (m) => m.conversationId],
  ["conversation", (_m, c) => c?.title ?? ""],
  ["participants", (_m, c) => (c?.members ?? []).map((x) => x.id).join(" ")],
  ["seq", (m) => String(m.seq)],
  ["message_id", (m) => m.messageId],
  ["sender_id", (m) => m.senderId],
  ["sender_name", (m) => m.senderName],
  ["sender_role", (m) => m.senderRole],
  ["kind", (m) => m.kind],
  ["body", (m) => m.body],
  ["rfq_id", (m) => m.rfqId ?? ""],
  ["hash", (m) => m.hash],
];

const csvCell = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/** The record as CSV, one row per message, with the participants and hash of each. */
export function toCsv(messages: ChatMessage[], conversations: Map<string, Conversation>): string {
  const header = CSV_COLUMNS.map(([name]) => name).join(",");
  const rows = messages.map((m) =>
    CSV_COLUMNS.map(([, cell]) => csvCell(cell(m, conversations.get(m.conversationId)))).join(",")
  );
  return [header, ...rows].join("\n") + "\n";
}
