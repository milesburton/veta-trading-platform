/**
 * Rates trade booking and positions: a booked trade keeps its term sheet and the mark it was
 * booked at; positions re-mark every live trade for the time since booking.
 */

import { type PostTrade, postTradeFor } from "./rates-post-trade.ts";
import {
  deltaHedge,
  describeProduct,
  markProduct,
  type Pricer,
  type ProductMark,
  RATES_BOOKS,
  type RatesProduct,
  type TradeSide,
  validateProduct,
} from "./rates-products.ts";

const YEAR_MS = 365 * 24 * 3_600_000;

export type RatesTradeState = "LIVE" | "MATURED" | "CANCELLED" | "EXERCISED" | "EXPIRED";

/** What happened to an option at expiry. */
export interface ExerciseRecord {
  decision: "exercised" | "expired";
  at: number;
  underlyingRate: number; // par rate of the underlying swap at expiry
  intrinsic: number; // our side, in currency
  underlyingTradeId?: string; // physical exercise: the swap it became
}

export interface RatesTrade extends Partial<PostTrade> {
  tradeId: string;
  state: RatesTradeState;
  product: RatesProduct;
  side: TradeSide;
  description: string;
  counterparty: string;
  book: string;
  traderId: string;
  bookedAt: number;
  bookedPv: number; // signed, our side
  premium: number; // as quoted at booking
  premiumUnit: ProductMark["premiumUnit"];
  hedgeFor?: string;
  rfqId?: string; // set when the trade came from a rates RFQ
  tradedLevel?: string; // e.g. "247.5 bp", as dealt
  exercisedFrom?: string; // the swaption this swap came from
  exercise?: ExerciseRecord;
  exerciseCheckedThrough?: number; // Bermudan: the last exercise date decided (and not exercised)
  ts: number;
}

/** A dealt price: `upfront` is what the buyer pays in currency for the product as specified. */
export interface Execution {
  upfront: number;
  level: string;
  rfqId: string;
}

export interface BookTradeRequest {
  product: RatesProduct;
  side?: TradeSide;
  counterparty?: string;
  book?: string;
  traderId?: string;
  deltaHedge?: boolean;
}

const SIDES: unknown[] = [undefined, "buy", "sell"];
const BOOKS: unknown[] = [undefined, ...RATES_BOOKS];

const REQUEST_CHECKS: ((r: Partial<BookTradeRequest>) => string | null)[] = [
  (r) => (SIDES.includes(r.side) ? null : "side must be buy or sell"),
  (r) => (BOOKS.includes(r.book) ? null : `book must be one of ${RATES_BOOKS.join(", ")}`),
  (r) =>
    r.counterparty === undefined || String(r.counterparty).trim().length > 0
      ? null
      : "counterparty must not be empty",
  (r) => validateProduct(r.product),
];

export function validateBookTradeRequest(req: Partial<BookTradeRequest>): string | null {
  return REQUEST_CHECKS.reduce<string | null>((problem, check) => problem ?? check(req), null);
}

const sideSign = (side: TradeSide): number => (side === "sell" ? -1 : 1);

/** Swaps carry their direction in the terms, so they are always booked as "buy". */
const tradeSide = (product: RatesProduct, side: TradeSide | undefined): TradeSide =>
  product.type === "irs" ? "buy" : (side ?? "buy");

const DEFAULT_BOOK: Record<RatesProduct["type"], string> = {
  irs: "RATES-SWAPS",
  option: "RATES-VOL",
  strategy: "RATES-VOL",
};

const MARK_RISK = ["pv", "delta", "dv01", "vega", "theta"] as const;

/** Today's mark with the risk signed for our side. */
const signedMark = async (
  pricer: Pricer,
  product: RatesProduct,
  side: TradeSide
): Promise<ProductMark> => {
  const mark = await markProduct(pricer, product);
  const s = sideSign(side);
  return { ...mark, ...Object.fromEntries(MARK_RISK.map((k) => [k, s * mark[k]])) };
};

export interface RatesQuote {
  description: string;
  side: TradeSide;
  mark: ProductMark;
  hedge: { product: RatesProduct; description: string } | null;
}

/** What booking would do: the description, our signed mark and the delta hedge on offer. */
export async function quoteProduct(
  pricer: Pricer,
  product: RatesProduct,
  requested?: TradeSide
): Promise<RatesQuote> {
  const side = tradeSide(product, requested);
  const mark = await signedMark(pricer, product, side);
  const hedge = await deltaHedge(pricer, product, mark.dv01);
  return {
    description: describeProduct(product, side),
    side,
    mark,
    hedge: hedge ? { product: hedge, description: describeProduct(hedge, "buy") } : null,
  };
}

/** The booking fields that come from a quote. */
const booked = (product: RatesProduct, q: RatesQuote) => ({
  product,
  side: q.side,
  description: q.description,
  bookedPv: q.mark.pv,
  premium: q.mark.premium,
  premiumUnit: q.mark.premiumUnit,
});

const ownership = (req: BookTradeRequest) => ({
  counterparty: req.counterparty?.trim() || "Street",
  book: req.book ?? DEFAULT_BOOK[req.product.type],
});

/** At a dealt price the cost is what was paid, so the difference to the mark is day-one P&L. */
const dealt = (q: RatesQuote, e: Execution) => ({
  bookedPv: (q.side === "sell" ? -1 : 1) * e.upfront,
  rfqId: e.rfqId,
  tradedLevel: e.level,
});

function tradeFrom(
  req: BookTradeRequest,
  q: RatesQuote,
  tradeId: string,
  now: number,
  execution?: Execution
): RatesTrade {
  return {
    tradeId,
    state: "LIVE",
    ...booked(req.product, q),
    ...(execution ? dealt(q, execution) : {}),
    ...ownership(req),
    traderId: String(req.traderId ?? "unknown"),
    bookedAt: now,
    ts: now,
  };
}

async function hedgeTrade(
  pricer: Pricer,
  trade: RatesTrade,
  hedge: RatesProduct,
  tradeId: string
): Promise<RatesTrade> {
  return {
    ...trade,
    ...booked(hedge, await quoteProduct(pricer, hedge)),
    tradeId,
    counterparty: "Street",
    book: "RATES-HEDGE",
    hedgeFor: trade.tradeId,
    tradedLevel: undefined,
  };
}

/** A new trade with its confirmation, clearing (swaps) and premium payment. */
export const withPostTrade = (t: RatesTrade): RatesTrade => ({ ...t, ...postTradeFor(t) });

/** Builds a trade (and, if asked, its delta hedge) booked at `now`, with its post-trade state. */
export async function buildTrades(
  pricer: Pricer,
  req: BookTradeRequest,
  nextId: () => string,
  now: number,
  execution?: Execution
): Promise<RatesTrade[]> {
  const q = await quoteProduct(pricer, req.product, req.side);
  const trade = tradeFrom(req, q, nextId(), now, execution);
  const hedge = req.deltaHedge ? q.hedge : null;
  const trades = hedge
    ? [trade, await hedgeTrade(pricer, trade, hedge.product, nextId())]
    : [trade];
  return trades.map(withPostTrade);
}

export interface PositionRow {
  tradeId: string;
  description: string;
  book: string;
  counterparty: string;
  side: TradeSide;
  bookedAt: number;
  bookedPv: number;
  pv: number;
  pnl: number;
  delta: number;
  dv01: number;
  vega: number;
  theta: number;
  matured: boolean;
  hedgeFor?: string;
}

export interface RiskTotals {
  pv: number;
  pnl: number;
  delta: number;
  dv01: number;
  vega: number;
  theta: number;
}

export interface RatesPositions {
  rows: PositionRow[];
  totals: RiskTotals;
  byBook: (RiskTotals & { book: string; trades: number })[];
  markedAt: number;
}

async function positionRow(pricer: Pricer, trade: RatesTrade, now: number): Promise<PositionRow> {
  const mark = await markProduct(
    pricer,
    trade.product,
    Math.max(0, now - trade.bookedAt) / YEAR_MS
  );
  const s = sideSign(trade.side);
  return {
    tradeId: trade.tradeId,
    description: trade.description,
    book: trade.book,
    counterparty: trade.counterparty,
    side: trade.side,
    bookedAt: trade.bookedAt,
    bookedPv: trade.bookedPv,
    pv: s * mark.pv,
    pnl: s * mark.pv - trade.bookedPv,
    delta: s * mark.delta,
    dv01: s * mark.dv01,
    vega: s * mark.vega,
    theta: s * mark.theta,
    matured: mark.matured,
    ...(trade.hedgeFor ? { hedgeFor: trade.hedgeFor } : {}),
  };
}

const RISK_KEYS: (keyof RiskTotals)[] = ["pv", "pnl", "delta", "dv01", "vega", "theta"];

const sumRisk = (rows: PositionRow[]): RiskTotals =>
  Object.fromEntries(
    RISK_KEYS.map((k) => [k, rows.reduce((sum, r) => sum + r[k], 0)])
  ) as unknown as RiskTotals;

/** Re-marks every live trade at `now` and adds up the risk, in total and by book. */
export async function positionsFor(
  pricer: Pricer,
  trades: RatesTrade[],
  now: number
): Promise<RatesPositions> {
  const live = trades.filter((t) => t.state === "LIVE").sort((a, b) => b.bookedAt - a.bookedAt);
  const rows = await Promise.all(live.map((t) => positionRow(pricer, t, now)));
  const books = [...new Set(rows.map((r) => r.book))].sort();
  return {
    rows,
    totals: sumRisk(rows),
    byBook: books.map((book) => {
      const inBook = rows.filter((r) => r.book === book);
      return { book, trades: inBook.length, ...sumRisk(inBook) };
    }),
    markedAt: now,
  };
}
