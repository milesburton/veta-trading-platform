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
import { PricingError } from "./rates-pricer.ts";
import { type Pricer, RATE_INDICES, RATES_BOOKS } from "./rates-products.ts";
import type { RfqStoreOps } from "./rfq-store.ts";

export interface RatesRouteContext {
  store: RfqStoreOps<RatesTrade>;
  pricer: Pricer;
  nextId: () => string;
  now: () => number;
  onBooked?: (trades: RatesTrade[]) => Promise<void>;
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

const cancel =
  (id: string): Route =>
  async (_req, _url, ctx) => {
    const trade = await ctx.store.get(id);
    if (!trade) return jsonError("Not found", 404);
    if (trade.state !== "LIVE") return jsonError(`Trade is ${trade.state}`, 409);
    const cancelled = { ...trade, state: "CANCELLED" as const, ts: ctx.now() };
    await ctx.store.set(id, cancelled);
    return json(cancelled);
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
};

const BY_ID: { method: string; path: RegExp; route: (id: string) => Route }[] = [
  { method: "PUT", path: /^\/rates\/trades\/([^/]+)\/cancel$/, route: cancel },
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
