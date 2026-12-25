/**
 * The rates RFQ desk inside the rfq service: the reference mid each RFQ quotes around,
 * booking a fill into the rates book, the /rates/rfq routes and the one-second ticker.
 * Live RFQs are held in memory (the source of truth while quoting) and written through to
 * the store on every change.
 */

import { json, jsonError } from "#veta/http";
import { buildTrades, type Execution, type RatesTrade } from "./rates-book.ts";
import { PricingError } from "./rates-pricer.ts";
import {
  isBermudan,
  describeProduct,
  markProduct,
  type OptionTerms,
  type Pricer,
  type RatesProduct,
  type TradeSide,
  validateProduct,
} from "./rates-products.ts";
import {
  answerCounter,
  BASIS_UNITS,
  counter,
  createRfq,
  declineAsDesk,
  DESK_ID,
  execute,
  type DealerQuote,
  type Fill,
  type NewRfq,
  type Outcome,
  panelProblem,
  pass,
  type QuoteBasis,
  quoteAsDesk,
  RATES_DEALERS,
  type RatesRfq,
  type Rng,
  tick,
  type Viewer,
  viewFor,
} from "./rates-rfq.ts";
import type { RfqStoreOps } from "./rfq-store.ts";

export interface RatesRfqContext {
  store: RfqStoreOps<RatesRfq>;
  trades: RfqStoreOps<RatesTrade>;
  pricer: Pricer;
  nextRfqId: () => string;
  nextTradeId: () => string;
  now: () => number;
  rng: Rng;
  /** Trades booked from a fill, for post-trade (clearing submission). */
  onBooked?: (trades: RatesTrade[]) => Promise<void>;
}

const DEFAULT_NOTIONAL = 10_000_000;

const productNotional = (p: RatesProduct): number =>
  p.type === "irs"
    ? p.swap.notional
    : Number((p.type === "option" ? p.option : p.strategy).notional ?? DEFAULT_NOTIONAL);

/**
 * Which bases each product can be quoted on; normal vol needs a single option (a swaption).
 * Strategies and Bermudans trade on premium, as they do in the market.
 */
const premiumOnly = (p: Exclude<RatesProduct, { type: "irs" }>): boolean =>
  p.type === "strategy" || isBermudan(p.option);

function basesFor(p: RatesProduct): QuoteBasis[] {
  if (p.type === "irs") return ["rate"];
  if (premiumOnly(p)) return ["premium"];
  return (p as OptionProduct).option.instrument === "swaption"
    ? ["premium", "black-vol", "normal-vol"]
    : ["premium", "black-vol"];
}

const VOL_TYPES: Partial<Record<QuoteBasis, "normal" | "lognormal">> = {
  "black-vol": "lognormal",
  "normal-vol": "normal",
};

/** The option's vol in `volType`, converted at the same price when it was given in the other. */
async function volIn(
  pricer: Pricer,
  option: OptionTerms,
  volType: "normal" | "lognormal"
): Promise<number> {
  if ((option.volType ?? "lognormal") === volType) return option.vol;
  const { equivalentVol } = await pricer.option(option);
  if (equivalentVol === undefined) {
    throw new PricingError("no equivalent vol for this option; quote it on premium", 400);
  }
  return equivalentVol;
}

/** For a vol basis the option is held in that basis's convention, so quotes are its vols. */
async function withBasisVol(
  pricer: Pricer,
  p: RatesProduct,
  basis: QuoteBasis
): Promise<RatesProduct> {
  const volType = VOL_TYPES[basis];
  if (p.type !== "option" || !volType) return p;
  const vol = await volIn(pricer, p.option, volType);
  return { ...p, option: { ...p.option, volType, vol } };
}

interface Reference {
  mid: number;
  width: number;
  unit: string;
}

type OptionProduct = Extract<RatesProduct, { type: "option" }>;
type Mark = Awaited<ReturnType<typeof markProduct>>;

const VOL_SCALE: Record<string, number> = { "black-vol": 100, "normal-vol": 10_000 };
const VOL_WIDTH: Record<string, number> = { "black-vol": 0.5, "normal-vol": 2 };

function premiumReference(mark: Mark): Reference {
  const per100 = mark.premiumUnit === "per100";
  const floor = per100 ? 0.05 : 0.5;
  return {
    mid: mark.premium,
    width: Math.max(floor, Math.abs(mark.premium) * 0.03),
    unit: per100 ? "per 100" : "bp",
  };
}

const volReference = (p: RatesProduct, basis: QuoteBasis): Reference => ({
  mid: (p as OptionProduct).option.vol * VOL_SCALE[basis],
  width: VOL_WIDTH[basis],
  unit: BASIS_UNITS[basis].unit,
});

/** The reference per basis; a swap rate is in percent, quoted 0.4bp wide. */
const REFERENCES: Record<QuoteBasis, (mark: Mark, p: RatesProduct, b: QuoteBasis) => Reference> = {
  rate: (mark) => ({ mid: mark.premium * 100, width: 0.004, unit: "%" }),
  premium: (mark) => premiumReference(mark),
  "black-vol": (_mark, p, b) => volReference(p, b),
  "normal-vol": (_mark, p, b) => volReference(p, b),
};

async function rawReference(
  pricer: Pricer,
  p: RatesProduct,
  basis: QuoteBasis
): Promise<Reference> {
  return REFERENCES[basis](await markProduct(pricer, p), p, basis);
}

/** The mid and standard width an RFQ quotes around; bigger tickets quote wider. */
export async function referenceFor(
  pricer: Pricer,
  p: RatesProduct,
  basis: QuoteBasis
): Promise<Reference> {
  const ref = await rawReference(pricer, p, basis);
  const size = 1 + Math.max(0, productNotional(p) / 100_000_000 - 1) * 0.25;
  return { ...ref, width: ref.width * size };
}

const opposite = (side: TradeSide): TradeSide => (side === "buy" ? "sell" : "buy");

interface Dealt {
  product: RatesProduct;
  upfront: number;
}

type Dealer = (pricer: Pricer, rfq: RatesRfq, level: number, side: TradeSide) => Promise<Dealt>;

/** A swap deals at the traded rate, nothing up front. */
const dealtSwap: Dealer = async (_pricer, rfq, level, side) => {
  const p = rfq.product as Extract<RatesProduct, { type: "irs" }>;
  const direction = side === "buy" ? "pay-fixed" : "receive-fixed";
  return { product: { ...p, swap: { ...p.swap, fixedRate: level / 100, direction } }, upfront: 0 };
};

const dealtPremium: Dealer = async (_pricer, rfq, level) => {
  const per = rfq.unit === "per 100" ? 100 : 10_000;
  return { product: rfq.product, upfront: (level / per) * productNotional(rfq.product) };
};

/** A vol quote deals at the option repriced at that vol. */
const dealtVol: Dealer = async (pricer, rfq, level) => {
  const option = rfq.product as OptionProduct;
  const terms: OptionTerms = { ...option.option, vol: level / VOL_SCALE[rfq.basis] };
  const priced = await pricer.option(terms);
  return { product: { ...option, option: terms }, upfront: priced.price };
};

const dealerFor = (rfq: RatesRfq): Dealer => {
  if (rfq.product.type === "irs") return dealtSwap;
  return rfq.basis === "premium" ? dealtPremium : dealtVol;
};

interface Booking {
  side: TradeSide;
  counterparty: string;
  traderId: string;
  hedge: boolean;
}

const internalBooking = (rfq: RatesRfq, fill: Fill): Booking => ({
  side: fill.side,
  counterparty: fill.dealerName,
  traderId: rfq.requesterId,
  hedge: rfq.deltaHedge,
});

const NO_QUOTE: Partial<DealerQuote> = {};

function clientBooking(rfq: RatesRfq, fill: Fill): Booking | null {
  if (fill.dealerId !== DESK_ID) return null;
  const q = rfq.quotes.find((x) => x.dealerId === DESK_ID) ?? NO_QUOTE;
  return {
    side: opposite(fill.side),
    counterparty: `Client ${rfq.requesterId}`,
    traderId: q.quotedBy ?? "desk",
    hedge: q.hedge !== false,
  };
}

/**
 * Who books what. On the firm's own RFQ the requester books its side against the dealer.
 * On a client's RFQ the desk books the other side, but only if the desk won.
 */
const bookingFor = (rfq: RatesRfq, fill: Fill): Booking | null =>
  (rfq.requesterRole === "external-client" ? clientBooking : internalBooking)(rfq, fill);

async function bookFill(ctx: RatesRfqContext, rfq: RatesRfq, fill: Fill): Promise<RatesTrade[]> {
  const booking = bookingFor(rfq, fill);
  if (!booking) return [];
  const { product, upfront } = await dealerFor(rfq)(ctx.pricer, rfq, fill.level, booking.side);
  const execution: Execution = { upfront, level: `${fill.level} ${rfq.unit}`, rfqId: rfq.rfqId };
  const trades = await buildTrades(
    ctx.pricer,
    {
      product,
      side: booking.side,
      counterparty: booking.counterparty,
      traderId: booking.traderId,
      deltaHedge: booking.hedge,
    },
    ctx.nextTradeId,
    fill.at,
    execution
  );
  await Promise.all(trades.map((t) => ctx.trades.set(t.tradeId, t)));
  await ctx.onBooked?.(trades);
  return trades;
}

type Body = Record<string, unknown>;

async function readBody(req: Request): Promise<Body | null> {
  const body: unknown = await req.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Body) : null;
}

const SIDES: unknown[] = [undefined, "buy", "sell"];
const TTL_RANGE = [15, 120];

const REQUEST_CHECKS: ((b: Body) => string | null)[] = [
  (b) => validateProduct(b.product),
  (b) => (SIDES.includes(b.side) ? null : "side must be buy or sell, or left out for a two-way"),
  (b) =>
    basesFor(b.product as RatesProduct).includes(b.basis as QuoteBasis)
      ? null
      : `basis must be one of ${basesFor(b.product as RatesProduct).join(", ")}`,
  (b) => panelProblem(b.panel, String(b.actorRole)),
  (b) => {
    const ttl = Number(b.ttlSeconds ?? 45);
    return ttl >= TTL_RANGE[0] && ttl <= TTL_RANGE[1] ? null : "ttlSeconds must be 15 to 120";
  },
];

const requestProblem = (b: Body): string | null =>
  REQUEST_CHECKS.reduce<string | null>((p, check) => p ?? check(b), null);

const viewerOf = (b: Body | URLSearchParams): Viewer =>
  b instanceof URLSearchParams
    ? { id: String(b.get("actorId")), role: String(b.get("actorRole")) }
    : { id: String(b.actorId), role: String(b.actorRole) };

/** The product without a side; a swap without the direction and rate, which the quotes set. */
const rfqDescription = (p: RatesProduct): string =>
  describeProduct(p, "buy")
    .replace(/^Buy /, "")
    .replace(/, (pay|receive) fixed [\d.]+%/, "");

export interface RfqDesk {
  handle(req: Request, url: URL): Promise<Response | null>;
  tick(): Promise<void>;
  load(): Promise<void>;
  /** An RFQ as `viewer` may see it, or null. */
  view(rfqId: string, viewer: Viewer): Promise<RatesRfq | null>;
  /** Sends an RFQ from a request body (actorId and actorRole included); a string is the problem. */
  submit(body: Record<string, unknown>): Promise<RatesRfq | string>;
}

export function createRfqDesk(ctx: RatesRfqContext): RfqDesk {
  const live = new Map<string, RatesRfq>();

  const save = async (rfq: RatesRfq): Promise<void> => {
    if (rfq.state === "QUOTING") live.set(rfq.rfqId, rfq);
    else live.delete(rfq.rfqId);
    await ctx.store.set(rfq.rfqId, rfq);
  };

  const find = async (id: string): Promise<RatesRfq | undefined> =>
    live.get(id) ?? (await ctx.store.get(id));

  /** Books a fill; a booking failure is recorded on the RFQ rather than undoing the trade. */
  async function settle(rfq: RatesRfq, fill: Fill): Promise<RatesRfq> {
    try {
      const trades = await bookFill(ctx, rfq, fill);
      return { ...rfq, fill: { ...fill, tradeIds: trades.map((t) => t.tradeId) } };
    } catch (err) {
      const detail = `booking failed: ${(err as Error).message}`;
      return { ...rfq, events: [...rfq.events, { at: ctx.now(), kind: "BOOKING_FAILED", detail }] };
    }
  }

  async function apply(outcome: Outcome, viewer: Viewer): Promise<Response> {
    const settled = outcome.fill ? await settle(outcome.rfq, outcome.fill) : outcome.rfq;
    await save(settled);
    const view = viewFor(settled, viewer);
    if (outcome.error) return json({ error: outcome.error, rfq: view }, 409);
    return json(view);
  }

  async function submit(b: Body): Promise<RatesRfq | string> {
    const problem = requestProblem(b);
    if (problem) return problem;
    const rfq = createRfq(await newRfqFrom(b), ctx.now(), ctx.rng);
    await save(rfq);
    return rfq;
  }

  async function create(req: Request): Promise<Response> {
    const b = await readBody(req);
    if (!b) return jsonError("Invalid JSON body", 400);
    const rfq = await submit(b);
    return typeof rfq === "string" ? jsonError(rfq, 400) : json(rfq, 201);
  }

  /** A checked request body as a new RFQ, priced off the reference. */
  async function newRfqFrom(b: Body): Promise<NewRfq> {
    const basis = b.basis as QuoteBasis;
    const product = await withBasisVol(ctx.pricer, b.product as RatesProduct, basis);
    const ref = await referenceFor(ctx.pricer, product, basis);
    const side = b.side as TradeSide | undefined;
    return {
      rfqId: ctx.nextRfqId(),
      product,
      description: rfqDescription(product),
      ...(side ? { side } : {}),
      basis,
      unit: ref.unit,
      panel: (b.panel as unknown[]).map(String),
      requesterId: String(b.actorId),
      requesterRole: String(b.actorRole),
      deltaHedge: b.deltaHedge === true,
      ttlSeconds: Number(b.ttlSeconds ?? 45),
      mid: ref.mid,
      width: ref.width,
    };
  }

  async function list(url: URL): Promise<Response> {
    const viewer = viewerOf(url.searchParams);
    const all = new Map((await ctx.store.values()).map((r) => [r.rfqId, r]));
    for (const r of live.values()) all.set(r.rfqId, r);
    const rfqs = [...all.values()]
      .map((r) => viewFor(r, viewer))
      .filter((r): r is RatesRfq => r !== null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100);
    return json({ rfqs });
  }

  async function getOne(id: string, url: URL): Promise<Response> {
    const rfq = await find(id);
    const view = rfq ? viewFor(rfq, viewerOf(url.searchParams)) : null;
    return view ? json(view) : jsonError("Not found", 404);
  }

  type Action = (rfq: RatesRfq, b: Body, now: number) => Outcome;

  const side = (b: Body): TradeSide => (b.side === "sell" ? "sell" : "buy");
  const actor = (b: Body): string => String(b.actorId);

  const ACTIONS: Record<string, Action> = {
    execute: (r, b, now) => execute(r, String(b.dealerId), side(b), actor(b), now, ctx.rng),
    counter: (r, b, now) => counter(r, String(b.dealerId), side(b), Number(b.level), actor(b), now),
    pass: (r, b, now) => pass(r, actor(b), now),
    "desk-quote": (r, b, now) =>
      quoteAsDesk(
        r,
        { bid: Number(b.bid), offer: Number(b.offer), hedge: b.hedge !== false },
        actor(b),
        now
      ),
    "desk-decline": (r, _b, now) => declineAsDesk(r, now),
    "desk-counter": (r, b, now) => answerCounter(r, b.accept === true, actor(b), now),
  };

  async function act(id: string, action: Action, req: Request): Promise<Response> {
    const b = await readBody(req);
    if (!b) return jsonError("Invalid JSON body", 400);
    const rfq = await find(id);
    const viewer = viewerOf(b);
    if (!rfq || !viewFor(rfq, viewer)) return jsonError("Not found", 404);
    return apply(action(rfq, b, ctx.now()), viewer);
  }

  const actionPath = /^\/rates\/rfq\/([^/]+)\/([a-z-]+)$/;
  const onePath = /^\/rates\/rfq\/([^/]+)$/;

  /** method + path → handler; the first match answers. */
  const ROUTES: [
    string,
    RegExp,
    (m: RegExpMatchArray, req: Request, url: URL) => Promise<Response>,
  ][] = [
    ["GET", /^\/rates\/rfq\/dealers$/, async () => json({ dealers: RATES_DEALERS })],
    ["POST", /^\/rates\/rfq$/, (_m, req) => create(req)],
    ["GET", /^\/rates\/rfq$/, (_m, _req, url) => list(url)],
    ["GET", onePath, (m, _req, url) => getOne(m[1], url)],
    ["POST", actionPath, (m, req) => act(m[1], ACTIONS[m[2]], req)],
  ];

  const isAction = (m: RegExpMatchArray): boolean => m.length < 3 || Object.hasOwn(ACTIONS, m[2]);

  async function route(req: Request, url: URL): Promise<Response | null> {
    const hits = ROUTES.filter(([method]) => method === req.method).map(([, pattern, handler]) => ({
      m: url.pathname.match(pattern),
      handler,
    }));
    const hit = hits.find(({ m }) => m !== null && isAction(m));
    return hit ? hit.handler(hit.m as RegExpMatchArray, req, url) : null;
  }

  return {
    view: async (rfqId, viewer) => {
      const rfq = await find(rfqId);
      return rfq ? viewFor(rfq, viewer) : null;
    },
    submit,
    handle: (req, url) =>
      route(req, url).catch((err: unknown) => {
        if (err instanceof PricingError) {
          return jsonError(err.message, err.status === 400 ? 400 : 502);
        }
        throw err;
      }),
    async tick() {
      const now = ctx.now();
      await Promise.all(
        [...live.values()].map((rfq) => {
          const next = tick(rfq, now, ctx.rng);
          return next === rfq ? Promise.resolve() : save(next);
        })
      );
    },
    async load() {
      const now = ctx.now();
      const stored = await ctx.store.values();
      await Promise.all(
        stored.filter((r) => r.state === "QUOTING").map((r) => save(tick(r, now, ctx.rng)))
      );
    },
  };
}

/** Serves /rates/rfq paths from the desk and everything else from `next`. */
export const withRatesRfqRoutes =
  (desk: RfqDesk, next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> =>
    (await desk.handle(req, new URL(req.url))) ?? next(req);
