/** HTTP routes for the rates book, served by the rfq service under /rates. */

import { json, jsonError } from "#veta/http";
import {
  type BookTradeRequest,
  buildTrades,
  positionsFor,
  quoteProduct,
  type RatesTrade,
  validateBookTradeRequest,
} from "./rates-book.ts";
import { confirmationText } from "./rates-confirmation.ts";
import type { LifecycleSummary } from "./rates-lifecycle.ts";
import { affirm, CCP_NAME, withEvent } from "./rates-post-trade.ts";
import { PricingError } from "./rates-pricer.ts";
import { type Pricer, RATE_INDICES, RATES_BOOKS } from "./rates-products.ts";
import type { RfqStoreOps } from "./rfq-store.ts";

export interface RatesRouteContext {
  store: RfqStoreOps<RatesTrade>;
  pricer: Pricer;
  nextId: () => string;
  now: () => number;
  onBooked?: (trades: RatesTrade[]) => Promise<void>;
  /** Runs the lifecycle sweep as of a time (see rates-lifecycle.ts). */
  runLifecycle?: (asOf: number) => Promise<LifecycleSummary>;
}

type Route = (req: Request, url: URL, ctx: RatesRouteContext) => Promise<Response | null>;

const PRODUCT_TYPES = [
  { type: "irs", label: "Interest rate swap (OIS)" },
  { type: "option", label: "Swaption, cap, floor or bond option" },
  { type: "strategy", label: "Option strategy (straddle, collar, butterfly…)" },
];

async function readBody(req: Request): Promise<Partial<BookTradeRequest> | null> {
  try {
    const body: unknown = await req.json();
    return typeof body === "object" && body !== null ? body : null;
  } catch {
    return null;
  }
}

/** Parses and checks a body; returns the problem as a 400 response. */
async function checkedBody(req: Request): Promise<BookTradeRequest | Response> {
  const body = await readBody(req);
  if (!body) return jsonError("Invalid JSON body", 400);
  const problem = validateBookTradeRequest(body);
  return problem ? jsonError(problem, 400) : (body as BookTradeRequest);
}

const catalogue: Route = async () =>
  json({ indices: Object.values(RATE_INDICES), books: RATES_BOOKS, productTypes: PRODUCT_TYPES });

const price: Route = async (req, _url, ctx) => {
  const body = await checkedBody(req);
  return body instanceof Response
    ? body
    : json(await quoteProduct(ctx.pricer, body.product, body.side));
};

const book: Route = async (req, _url, ctx) => {
  const body = await checkedBody(req);
  if (body instanceof Response) return body;
  const trades = await buildTrades(ctx.pricer, body, ctx.nextId, ctx.now());
  await Promise.all(trades.map((t) => ctx.store.set(t.tradeId, t)));
  await ctx.onBooked?.(trades);
  return json({ trades }, 201);
};

const FILTERS: (keyof RatesTrade)[] = ["book", "traderId", "state", "counterparty"];

const listTrades: Route = async (_req, url, ctx) => {
  const all = (await ctx.store.values()).sort((a, b) => b.bookedAt - a.bookedAt);
  const trades = FILTERS.reduce((rows, key) => {
    const want = url.searchParams.get(key);
    return want ? rows.filter((t) => String(t[key]) === want) : rows;
  }, all);
  return json({ trades: trades.slice(0, 500), total: trades.length });
};

const positions: Route = async (_req, url, ctx) => {
  const want = url.searchParams.get("book");
  const all = await ctx.store.values();
  return json(
    await positionsFor(ctx.pricer, want ? all.filter((t) => t.book === want) : all, ctx.now())
  );
};

/** Why a trade can't be cancelled: it is not live, or it is (being) cleared at the CCP. */
function cancelProblem(trade: RatesTrade): string | null {
  return trade.state === "LIVE"
    ? clearingProblem(trade.clearing?.status)
    : `Trade is ${trade.state}`;
}

const AT_CCP = new Set(["cleared", "pending"]);

const clearingProblem = (status: string | undefined): string | null =>
  status && AT_CCP.has(status)
    ? `Swap is ${status} at ${CCP_NAME}: offset it with an opposite trade instead`
    : null;

/** A cancelled trade owes nothing: its pending payments are dropped. */
function cancelled(trade: RatesTrade, at: number): RatesTrade {
  const settlements = (trade.settlements ?? []).filter((s) => s.status === "settled");
  const next = { ...trade, state: "CANCELLED" as const, settlements, ts: at };
  return trade.events ? withEvent(next, at, "cancelled", "trade cancelled") : next;
}

const cancel =
  (id: string): Route =>
  async (_req, _url, ctx) => {
    const trade = await ctx.store.get(id);
    if (!trade) return jsonError("Not found", 404);
    const problem = cancelProblem(trade);
    if (problem) return jsonError(problem, 409);
    const next = cancelled(trade, ctx.now());
    await ctx.store.set(id, next);
    return json(next);
  };

const confirmation =
  (id: string): Route =>
  async (_req, _url, ctx) => {
    const trade = await ctx.store.get(id);
    if (!trade) return jsonError("Not found", 404);
    return json({
      tradeId: id,
      confirmation: trade.confirmation ?? null,
      text: confirmationText(trade),
    });
  };

async function actorOf(req: Request): Promise<string> {
  const body = (await req.json().catch(() => ({}))) as { actorId?: unknown };
  return typeof body.actorId === "string" && body.actorId ? body.actorId : "unknown";
}

const affirmConfirmation =
  (id: string): Route =>
  async (req, _url, ctx) => {
    const trade = await ctx.store.get(id);
    if (!trade?.confirmation) return jsonError("Not found", 404);
    const next = affirm(trade, await actorOf(req), ctx.now());
    if (!next) return jsonError("Confirmation is already affirmed", 409);
    await ctx.store.set(id, next);
    return json(next);
  };

/** The end of a YYYY-MM-DD day in UTC, or now when no date is given. */
function asOfFrom(value: unknown, now: number): number | null {
  if (!value) return now;
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? Date.parse(`${value}T23:59:59Z`)
    : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

const runLifecycle: Route = async (req, _url, ctx) => {
  if (!ctx.runLifecycle) return jsonError("Lifecycle is not available", 503);
  const body = (await req.json().catch(() => ({}))) as { asOf?: unknown };
  const asOf = asOfFrom(body.asOf, ctx.now());
  if (asOf === null) return jsonError("asOf must be a date (YYYY-MM-DD)", 400);
  return json(await ctx.runLifecycle(asOf));
};

const getTrade =
  (id: string): Route =>
  async (_req, _url, ctx) => {
    const trade = await ctx.store.get(id);
    return trade ? json(trade) : jsonError("Not found", 404);
  };

const FIXED: Record<string, Route> = {
  "GET /rates/catalogue": catalogue,
  "POST /rates/price": price,
  "POST /rates/trades": book,
  "GET /rates/trades": listTrades,
  "GET /rates/positions": positions,
  "POST /rates/lifecycle/run": runLifecycle,
};

const BY_ID: { method: string; path: RegExp; route: (id: string) => Route }[] = [
  { method: "PUT", path: /^\/rates\/trades\/([^/]+)\/cancel$/, route: cancel },
  { method: "GET", path: /^\/rates\/trades\/([^/]+)\/confirmation$/, route: confirmation },
  {
    method: "PUT",
    path: /^\/rates\/trades\/([^/]+)\/confirmation\/affirm$/,
    route: affirmConfirmation,
  },
  { method: "GET", path: /^\/rates\/trades\/([^/]+)$/, route: getTrade },
];

function routeFor(method: string, path: string): Route | null {
  const fixed = FIXED[`${method} ${path}`];
  if (fixed) return fixed;
  const match = BY_ID.map((r) => ({ r, m: r.method === method ? path.match(r.path) : null })).find(
    ({ m }) => m !== null
  );
  return match?.m ? match.r.route(match.m[1]) : null;
}

/** A pricing problem becomes the analytics message: 400 for bad terms, 502 otherwise. */
function pricingFailure(err: unknown): Response {
  if (err instanceof PricingError) return jsonError(err.message, err.status === 400 ? 400 : 502);
  throw err;
}

/** Handles a /rates request, or returns null when the path is not a rates route. */
export async function handleRatesRoute(
  req: Request,
  url: URL,
  ctx: RatesRouteContext
): Promise<Response | null> {
  const route = routeFor(req.method, url.pathname);
  return route ? route(req, url, ctx).catch(pricingFailure) : null;
}

/** Serves /rates paths from the rates book and everything else from `next`. */
export const withRatesRoutes =
  (ctx: RatesRouteContext, next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    return (await handleRatesRoute(req, url, ctx)) ?? next(req);
  };
