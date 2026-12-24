/**
 * /chat routes in the rfq service. The gateway sets actorId, actorRole and actorName from the
 * session and checks new members against the user directory, so both are trusted here.
 */

import { json, jsonError } from "#veta/http";
import type { ChatStore } from "./chat-store.ts";
import {
  type Actor,
  type Axe,
  bodyProblem,
  type ChatMessage,
  type Conversation,
  canPostAxe,
  directId,
  filterFrom,
  isClient,
  isMember,
  type Member,
  type MessageKind,
  newConversationProblem,
  parseQuote,
  type QuoteRequest,
  receiptsFor,
  rfqThreadId,
  titleFor,
  toCsv,
  verifyChain,
} from "./chat.ts";
import { describeProduct, type TradeSide, validateProduct } from "./rates-products.ts";
import type { RfqDesk } from "./rates-rfq-desk.ts";
import type { RatesRfq } from "./rates-rfq.ts";

export interface ChatContext {
  store: ChatStore;
  desk: Pick<RfqDesk, "view" | "submit">;
  now: () => number;
  nextId: (prefix: string) => string;
}

type Body = Record<string, unknown>;

const ONLINE_MS = 30_000;
const PAGE = 200;
const COMPLIANCE_ROLES = new Set(["compliance", "admin"]);

async function readBody(req: Request): Promise<Body | null> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : null;
}

const actorOf = (src: Body | URLSearchParams): Actor => {
  const get = (k: string) => (src instanceof URLSearchParams ? src.get(k) : src[k]);
  return {
    id: String(get("actorId")),
    name: String(get("actorName") ?? get("actorId")),
    role: String(get("actorRole")),
  };
};

const asMember = (a: Actor): Member => ({ id: a.id, name: a.name, role: a.role });

const toMembers = (raw: unknown): Member[] =>
  Array.isArray(raw)
    ? raw
        .filter((m): m is Member => typeof m === "object" && m !== null && "id" in m)
        .map((m) => ({
          id: String(m.id),
          name: String(m.name ?? m.id),
          role: String(m.role),
          firm: m.firm ?? null,
        }))
    : [];

/** The conversation with `m` in it, under the name it has now. */
const withMember = (c: Conversation, m: Member): Conversation => {
  const others = c.members.filter((x) => x.id !== m.id);
  return others.length === c.members.length
    ? { ...c, members: [...c.members, m] }
    : { ...c, members: c.members.map((x) => (x.id === m.id ? { ...x, name: m.name } : x)) };
};

/** A price request from a recognised message or an axe: client RFQs include the VETA desk. */
function rfqRequest(
  product: QuoteRequest["product"],
  side: TradeSide | undefined,
  actor: Actor
): Body {
  return {
    product,
    ...(side ? { side } : {}),
    basis: product.type === "irs" ? "rate" : "premium",
    panel: isClient(actor.role) ? ["VETA", "NBM", "CWY"] : ["NBM", "CWY", "MRD"],
    ttlSeconds: 45,
    deltaHedge: false,
    actorId: actor.id,
    actorRole: actor.role,
  };
}

const opposite = (side: TradeSide): TradeSide => (side === "buy" ? "sell" : "buy");

/** What a message would ask the dealers for, if anything. */
function priceRequestOf(
  m: ChatMessage
): { product: QuoteRequest["product"]; side?: TradeSide } | null {
  if (m.quote) return m.quote;
  return m.axe ? { product: m.axe.product, side: opposite(m.axe.side) } : null;
}

/** A text message, recognised as a price request when it reads as one. */
function textMessage(body: string): { kind: MessageKind; quote?: QuoteRequest } {
  const found = parseQuote(body);
  if (!found) return { kind: "text" };
  const description = describeProduct(found.product, found.side ?? "buy").replace(/^Buy /, "");
  return { kind: "quote", quote: { ...found, description } };
}

const SIDES = new Set(["buy", "sell"]);

const objectOf = (raw: unknown): Body =>
  (typeof raw === "object" && raw !== null ? raw : {}) as Body;

const axeProblem = (a: Body, actor: Actor): string | null =>
  [
    canPostAxe(actor.role) ? null : "only the desk can post axes",
    validateProduct(a.product),
    SIDES.has(String(a.side)) ? null : "side must be buy or sell",
  ].find(Boolean) ?? null;

const optionalText = (a: Body, k: string) =>
  typeof a[k] === "string" && a[k] ? { [k]: String(a[k]).slice(0, 120) } : {};

const AXE_WORDS: Record<TradeSide, string> = { buy: "we buy", sell: "we sell" };

/** The axe's own text, or a line describing it. */
const axeText = (body: unknown, axe: Axe): string =>
  (typeof body === "string" && body.trim()
    ? body.trim()
    : `Axe: ${AXE_WORDS[axe.side]} ${axe.description}`
  ).slice(0, 2_000);

function axeFrom(raw: unknown, actor: Actor): Axe | string {
  const a = objectOf(raw);
  const problem = axeProblem(a, actor);
  if (problem) return problem;
  const product = a.product as Axe["product"];
  const optional = (k: string) => optionalText(a, k);
  return {
    product,
    side: a.side as TradeSide,
    description: describeProduct(product, "buy").replace(/^Buy /, ""),
    ...optional("size"),
    ...optional("level"),
    ...optional("note"),
  };
}

export interface Chat {
  handle(req: Request, url: URL): Promise<Response | null>;
}

export function createChat(ctx: ChatContext): Chat {
  const seen = new Map<string, number>();

  const touch = (actor: Actor) => {
    seen.set(actor.id, ctx.now());
  };
  const online = (id: string) => ctx.now() - (seen.get(id) ?? 0) < ONLINE_MS;

  const post = (
    c: Conversation,
    actor: Actor,
    m: Partial<ChatMessage> & { kind: MessageKind; body: string }
  ) =>
    ctx.store.append({
      messageId: ctx.nextId("CM"),
      conversationId: c.conversationId,
      senderId: actor.id,
      senderName: actor.name,
      senderRole: actor.role,
      sentAt: ctx.now(),
      ...m,
    });

  async function summary(c: Conversation, actor: Actor) {
    const reads = await ctx.store.reads(c.conversationId);
    const last = await ctx.store.last(c.conversationId);
    return {
      ...c,
      last: last ?? null,
      unread: await ctx.store.unread(c.conversationId, actor.id, reads[actor.id] ?? 0),
      online: Object.fromEntries(c.members.map((m) => [m.id, online(m.id)])),
    };
  }

  const lastAt = (r: { last: ChatMessage | null; createdAt: number }) =>
    r.last?.sentAt ?? r.createdAt;

  async function list(url: URL): Promise<Response> {
    const actor = actorOf(url.searchParams);
    const mine = (await ctx.store.conversations.values()).filter((c) => isMember(c, actor.id));
    const rows = await Promise.all(mine.map((c) => summary(c, actor)));
    rows.sort((a, b) => lastAt(b) - lastAt(a));
    return json({ conversations: rows });
  }

  async function open(b: Body): Promise<Response> {
    const actor = actorOf(b);
    const members = toMembers(b.members).filter((m) => m.id !== actor.id);
    const problem = newConversationProblem(b.kind, members, actor);
    if (problem) return jsonError(problem, 400);
    const c = newConversation(b.kind as "direct" | "group", actor, members, b.title);
    const existing = await ctx.store.conversations.get(c.conversationId);
    if (existing) return json(existing);
    await ctx.store.conversations.set(c.conversationId, c);
    return json(c, 201);
  }

  /** A direct conversation is named for both people; a group for the others unless titled. */
  const NEW_CONVERSATION = {
    direct: (actor: Actor, members: Member[]) => ({
      id: directId(actor.id, members[0].id),
      named: [asMember(actor), ...members],
    }),
    group: (_actor: Actor, members: Member[]) => ({ id: ctx.nextId("GRP"), named: members }),
  };

  function newConversation(
    kind: "direct" | "group",
    actor: Actor,
    members: Member[],
    title: unknown
  ): Conversation {
    const { id, named } = NEW_CONVERSATION[kind](actor, members);
    return {
      conversationId: id,
      kind,
      title: titleFor(named, title),
      members: [asMember(actor), ...members],
      createdBy: actor.id,
      createdAt: ctx.now(),
      state: "OPEN",
    };
  }

  async function memberOf(id: string, actor: Actor): Promise<Conversation | null> {
    const c = await ctx.store.conversations.get(id);
    return c && isMember(c, actor.id) ? c : null;
  }

  async function messages(id: string, url: URL): Promise<Response> {
    const actor = actorOf(url.searchParams);
    const c = await memberOf(id, actor);
    if (!c) return jsonError("Not found", 404);
    const after = Number(url.searchParams.get("after") ?? 0) || 0;
    const reads = await ctx.store.reads(id);
    return json({
      conversation: c,
      messages: await ctx.store.messages(id, after, PAGE),
      receipts: receiptsFor(c, reads, actor.id),
      online: Object.fromEntries(c.members.map((m) => [m.id, online(m.id)])),
    });
  }

  async function send(id: string, b: Body): Promise<Response> {
    const actor = actorOf(b);
    const c = await memberOf(id, actor);
    if (!c) return jsonError("Not found", 404);
    return b.kind === "axe" ? sendAxe(c, actor, b) : sendText(c, actor, b);
  }

  async function sendAxe(c: Conversation, actor: Actor, b: Body): Promise<Response> {
    const axe = axeFrom(b.axe, actor);
    if (typeof axe === "string") return jsonError(axe, 400);
    return json(await post(c, actor, { kind: "axe", body: axeText(b.body, axe), axe }), 201);
  }

  async function sendText(c: Conversation, actor: Actor, b: Body): Promise<Response> {
    const problem = bodyProblem(b.body);
    if (problem) return jsonError(problem, 400);
    const body = String(b.body).trim();
    return json(await post(c, actor, { body, ...textMessage(body) }), 201);
  }

  async function markRead(id: string, b: Body): Promise<Response> {
    const actor = actorOf(b);
    const c = await memberOf(id, actor);
    if (!c) return jsonError("Not found", 404);
    await ctx.store.markRead(id, actor.id, Number(b.seq) || 0);
    return json({ ok: true });
  }

  /** The thread on a client RFQ that names the desk: the client and whoever on the desk opens it. */
  const threadable = (rfq: RatesRfq | null): rfq is RatesRfq =>
    rfq !== null && isClient(rfq.requesterRole) && rfq.quotes.some((q) => q.dealerId === "VETA");

  async function rfqThread(rfqId: string, b: Body): Promise<Response> {
    const actor = actorOf(b);
    const rfq = await ctx.desk.view(rfqId, { id: actor.id, role: actor.role });
    if (!threadable(rfq)) return jsonError("Not found", 404);
    const id = rfqThreadId(rfqId);
    const c = (await ctx.store.conversations.get(id)) ?? newRfqThread(id, rfq, actor);
    const joined = withMember(c, asMember(actor));
    await ctx.store.conversations.set(id, joined);
    return json(joined);
  }

  const newRfqThread = (id: string, rfq: RatesRfq, actor: Actor): Conversation => ({
    conversationId: id,
    kind: "rfq",
    title: `${rfq.rfqId} · ${rfq.description}`,
    members: [
      ...(actor.id === rfq.requesterId
        ? []
        : [{ id: rfq.requesterId, name: rfq.requesterId, role: rfq.requesterRole }]),
      asMember(actor),
    ],
    rfqId: rfq.rfqId,
    createdBy: actor.id,
    createdAt: ctx.now(),
    state: "OPEN",
  });

  /** The price request in message `seq` of the conversation, if it has one. */
  async function askAt(c: Conversation, seq: number) {
    const [m] = await ctx.store.messages(c.conversationId, seq - 1, 1);
    return m?.seq === seq ? priceRequestOf(m) : null;
  }

  /** Turns a recognised quote message or an axe into an RFQ, and says so in the conversation. */
  async function toRfq(id: string, seq: number, b: Body): Promise<Response> {
    const actor = actorOf(b);
    const c = await memberOf(id, actor);
    if (!c) return jsonError("Not found", 404);
    const ask = await askAt(c, seq);
    if (!ask) return jsonError("Not found", 404);
    const rfq = await ctx.desk.submit(rfqRequest(ask.product, ask.side, actor));
    return typeof rfq === "string" ? jsonError(rfq, 400) : announced(c, actor, rfq);
  }

  async function announced(c: Conversation, actor: Actor, rfq: RatesRfq): Promise<Response> {
    const panel = rfq.quotes.map((q) => q.dealerName).join(", ");
    await post(c, actor, {
      kind: "system",
      body: `${actor.name} sent RFQ ${rfq.rfqId} for ${rfq.description} to ${panel}`,
      rfqId: rfq.rfqId,
    });
    return json(rfq, 201);
  }

  const compliant = (url: URL) => COMPLIANCE_ROLES.has(String(url.searchParams.get("actorRole")));

  async function conversationsById() {
    return new Map((await ctx.store.conversations.values()).map((c) => [c.conversationId, c]));
  }

  async function search(url: URL): Promise<Response> {
    const found = await ctx.store.search(filterFrom(url.searchParams));
    const byId = await conversationsById();
    const titles = Object.fromEntries(
      found.map((m) => [m.conversationId, byId.get(m.conversationId)?.title ?? ""])
    );
    return json({ messages: found, titles });
  }

  async function exportCsv(url: URL): Promise<Response> {
    const found = await ctx.store.search({ ...filterFrom(url.searchParams), limit: 100_000 });
    return new Response(toCsv(found, await conversationsById()), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="veta-chat-${new Date(ctx.now()).toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  async function verify(): Promise<Response> {
    const all = await ctx.store.all();
    const byConversation = Map.groupBy(all, (m) => m.conversationId);
    const breaks = [...byConversation.values()].flatMap(verifyChain);
    return json({
      conversations: byConversation.size,
      messages: all.length,
      breaks,
      verifiedAt: ctx.now(),
    });
  }

  type Handler = (m: RegExpMatchArray, req: Request, url: URL) => Promise<Response>;

  const withBody =
    (f: (m: RegExpMatchArray, b: Body) => Promise<Response>): Handler =>
    async (m, req) => {
      const b = await readBody(req);
      if (!b) return jsonError("Invalid JSON body", 400);
      touch(actorOf(b));
      return f(m, b);
    };

  const withQuery =
    (f: (m: RegExpMatchArray, url: URL) => Promise<Response>): Handler =>
    (m, _req, url) => {
      touch(actorOf(url.searchParams));
      return f(m, url);
    };

  const complianceOnly =
    (f: (url: URL) => Promise<Response>): Handler =>
    (_m, _req, url) =>
      compliant(url) ? f(url) : Promise.resolve(jsonError("forbidden", 403));

  const ROUTES: [string, RegExp, Handler][] = [
    ["GET", /^\/chat\/conversations$/, withQuery((_m, url) => list(url))],
    ["POST", /^\/chat\/conversations$/, withBody((_m, b) => open(b))],
    [
      "GET",
      /^\/chat\/conversations\/([\w-]+)\/messages$/,
      withQuery((m, url) => messages(m[1], url)),
    ],
    ["POST", /^\/chat\/conversations\/([\w-]+)\/messages$/, withBody((m, b) => send(m[1], b))],
    ["POST", /^\/chat\/conversations\/([\w-]+)\/read$/, withBody((m, b) => markRead(m[1], b))],
    [
      "POST",
      /^\/chat\/conversations\/([\w-]+)\/messages\/(\d+)\/rfq$/,
      withBody((m, b) => toRfq(m[1], Number(m[2]), b)),
    ],
    ["POST", /^\/chat\/rfq\/([\w-]+)$/, withBody((m, b) => rfqThread(m[1], b))],
    ["GET", /^\/chat\/compliance\/messages$/, complianceOnly(search)],
    ["GET", /^\/chat\/compliance\/export$/, complianceOnly(exportCsv)],
    ["GET", /^\/chat\/compliance\/verify$/, complianceOnly(verify)],
  ];

  return {
    async handle(req, url) {
      const hit = ROUTES.filter(([method]) => method === req.method)
        .map(([, pattern, handler]) => ({ m: url.pathname.match(pattern), handler }))
        .find(({ m }) => m !== null);
      return hit ? hit.handler(hit.m as RegExpMatchArray, req, url) : null;
    },
  };
}

/** Serves /chat paths from the chat and everything else from `next`. */
export const withChatRoutes =
  (chat: Chat, next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> =>
    (await chat.handle(req, new URL(req.url))) ?? next(req);
