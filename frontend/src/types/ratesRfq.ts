/** Rates RFQ types, mirroring backend/src/rfq/rates-rfq.ts. */
import type { RatesProduct, TradeSide } from "@veta/frontend/types/ratesBook.ts";

export type QuoteBasis = "premium" | "black-vol" | "normal-vol" | "rate";
export type RfqState = "QUOTING" | "EXECUTED" | "PASSED" | "EXPIRED";
export type QuoteStatus =
  | "PENDING"
  | "QUOTED"
  | "DECLINED"
  | "COUNTERED"
  | "DONE"
  | "DONE_AWAY"
  | "NOT_DONE";

export interface RatesDealer {
  id: string;
  name: string;
  width: number;
  responseRate: number;
  lastLookRate: number;
  human?: boolean;
}

export interface DealerQuote {
  dealerId: string;
  dealerName: string;
  human: boolean;
  status: QuoteStatus;
  bid?: number;
  offer?: number;
  quotedAt?: number;
  quotedBy?: string;
  hedge?: boolean;
  counter?: { side: TradeSide; level: number; at: number };
  note?: string;
}

export interface RfqEvent {
  at: number;
  kind: string;
  dealerId?: string;
  detail: string;
}

export interface RfqFill {
  dealerId: string;
  dealerName: string;
  side: TradeSide;
  level: number;
  at: number;
  tradeIds?: string[];
}

export interface RatesRfq {
  rfqId: string;
  state: RfqState;
  product: RatesProduct;
  description: string;
  side?: TradeSide;
  basis: QuoteBasis;
  unit: string;
  requesterId: string;
  requesterRole: string;
  deltaHedge: boolean;
  createdAt: number;
  expiresAt: number;
  mid: number;
  width: number;
  quotes: DealerQuote[];
  events: RfqEvent[];
  fill?: RfqFill;
  cover?: number;
  ts: number;
}

export interface NewRatesRfq {
  product: RatesProduct;
  side?: TradeSide;
  basis: QuoteBasis;
  panel: string[];
  ttlSeconds: number;
  deltaHedge: boolean;
}

export type RfqAction =
  | "execute"
  | "counter"
  | "pass"
  | "desk-quote"
  | "desk-decline"
  | "desk-counter";

export interface RfqActionRequest {
  rfqId: string;
  action: RfqAction;
  body?: Record<string, unknown>;
}
