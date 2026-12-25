/**
 * The confirmation (term sheet) for a rates trade, as plain text. See platform/rates-post-trade.
 */

import { CCP_NAME, type PostTrade, spotDate } from "./rates-post-trade.ts";
import {
  bermudanSchedule,
  isBermudan,
  type OptionTerms,
  RATE_INDICES,
  type RatesProduct,
  shortAmount,
  type StrategyTerms,
  type SwapTerms,
  type TradeSide,
} from "./rates-products.ts";

const DESK_NAME = "VETA Rates Desk";

/** The trade fields a confirmation shows. */
export interface Confirmable extends Partial<PostTrade> {
  tradeId: string;
  product: RatesProduct;
  side: TradeSide;
  description: string;
  counterparty: string;
  book: string;
  bookedAt: number;
  tradedLevel?: string;
}

/** `date` plus a whole number of months (years × 12, rounded), as YYYY-MM-DD. */
export function addYears(date: string, years: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + Math.round(years * 12));
  return d.toISOString().slice(0, 10);
}

const pct = (rate: number, dp = 4): string => `${(rate * 100).toFixed(dp)}%`;
const FREQUENCY: Record<number, string> = { 1: "Annual", 2: "Semi-annual", 4: "Quarterly" };
const amount = (currency: string, n: number): string =>
  `${currency} ${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Line = [string, string];

function swapLines(t: Confirmable, swap: SwapTerms): Line[] {
  const conv = RATE_INDICES[t.product.index];
  const effective = addYears(spotDate(t.product, t.bookedAt), swap.startYears);
  const fixedPayer = swap.direction === "pay-fixed" ? DESK_NAME : t.counterparty;
  return [
    ["Notional", amount(conv.currency, swap.notional)],
    ["Effective date", effective],
    ["Termination date", addYears(effective, swap.tenorYears)],
    ["Fixed rate payer", fixedPayer],
    ["Fixed rate", pct(swap.fixedRate)],
    ["Fixed leg", `${FREQUENCY[conv.fixedFrequency]}, ${conv.dayCount}`],
    ["Floating rate option", `${conv.label} compounded in arrears, ${conv.dayCount}`],
  ];
}

const buyerSeller = (t: Confirmable): Line[] => [
  ["Buyer", t.side === "buy" ? DESK_NAME : t.counterparty],
  ["Seller", t.side === "buy" ? t.counterparty : DESK_NAME],
];

const tradeDate = (t: Confirmable): string => new Date(t.bookedAt).toISOString().slice(0, 10);

/** European: one expiry. Bermudan: every exercise date, then the swap is co-terminal. */
function exerciseLines(t: Confirmable, o: OptionTerms): Line[] {
  const index = RATE_INDICES[t.product.index].label;
  const at = (years: number) => addYears(tradeDate(t), years);
  if (!isBermudan(o)) {
    return [
      ["Exercise", `European, expiry ${at(Number(o.expiryYears))}`],
      ["Underlying swap", `${o.tenorYears}y ${index} OIS from expiry, fixed ${pct(o.strike)}`],
    ];
  }
  const maturity = at(Number(o.expiryYears) + o.tenorYears);
  return [
    ["Exercise", `Bermudan, on ${bermudanSchedule(o).map(at).join(", ")}`],
    [
      "Underlying swap",
      `${index} OIS from exercise to ${maturity} (co-terminal), fixed ${pct(o.strike)}`,
    ],
  ];
}

function swaptionLines(t: Confirmable, o: OptionTerms, settlement: string): Line[] {
  const [exercise, underlying] = exerciseLines(t, o);
  return [
    ...buyerSeller(t),
    ["Option type", o.side === "receiver" ? "Receiver swaption" : "Payer swaption"],
    exercise,
    [
      "Settlement",
      settlement === "cash"
        ? "Cash settled at intrinsic value"
        : "Physical, into the underlying swap",
    ],
    underlying,
    ["Notional", amount(RATE_INDICES[t.product.index].currency, Number(o.notional ?? 10_000_000))],
  ];
}

function otherOptionLines(t: Confirmable, terms: OptionTerms | StrategyTerms): Line[] {
  const trade = new Date(t.bookedAt).toISOString().slice(0, 10);
  const last = terms.expiryYears
    ? `Expiry ${addYears(trade, terms.expiryYears)}`
    : `Maturity ${addYears(trade, terms.tenorYears)}`;
  return [
    ...buyerSeller(t),
    ["Term", last],
    ["Strike", String(terms.strike)],
    ["Notional", shortAmount(Number(terms.notional ?? 10_000_000))],
  ];
}

const PRODUCT_LINES: {
  [K in RatesProduct["type"]]: (t: Confirmable, p: Extract<RatesProduct, { type: K }>) => Line[];
} = {
  irs: (t, p) => swapLines(t, p.swap),
  option: (t, p) =>
    p.option.instrument === "swaption"
      ? swaptionLines(t, p.option, p.settlement ?? "physical")
      : otherOptionLines(t, p.option),
  strategy: (t, p) => otherOptionLines(t, p.strategy),
};

const productLines = (t: Confirmable): Line[] =>
  (PRODUCT_LINES[t.product.type] as (t: Confirmable, p: RatesProduct) => Line[])(t, t.product);

function premiumLines(t: Confirmable): Line[] {
  const premium = t.settlements?.find((s) => s.kind === "premium");
  if (!premium) return [];
  const payer = premium.amount < 0 ? DESK_NAME : t.counterparty;
  return [
    [
      "Premium",
      `${amount(premium.currency, premium.amount)} paid by ${payer} on ${premium.payDate}`,
    ],
  ];
}

const clearingLine = (t: Confirmable): Line =>
  t.clearing
    ? [
        "Clearing",
        `${CCP_NAME}${t.clearing.ccpTradeId ? `, ${t.clearing.ccpTradeId}` : ""} (${t.clearing.status})`,
      ]
    : ["Clearing", "Uncleared, bilateral under ISDA Master Agreement and CSA"];

const statusLine = (t: Confirmable): Line => [
  "Status",
  t.confirmation?.status === "affirmed"
    ? `Affirmed by ${t.confirmation.affirmedBy}`
    : "Issued, awaiting affirmation",
];

/** The confirmation as aligned "Label: value" lines. */
export function confirmationText(t: Confirmable): string {
  const lines: Line[] = [
    ["Trade reference", t.tradeId],
    ["Trade date", new Date(t.bookedAt).toISOString().slice(0, 10)],
    ["Parties", `${DESK_NAME} (book ${t.book}) and ${t.counterparty}`],
    ["Transaction", t.description],
    ...(t.tradedLevel ? ([["Dealt level", t.tradedLevel]] as Line[]) : []),
    ...productLines(t),
    ...premiumLines(t),
    clearingLine(t),
    ["Documentation", "ISDA 2021 Interest Rate Derivatives Definitions"],
    statusLine(t),
  ];
  const width = Math.max(...lines.map(([label]) => label.length));
  return [
    `CONFIRMATION ${t.tradeId}`,
    "",
    ...lines.map(([l, v]) => `${l.padEnd(width)}  ${v}`),
  ].join("\n");
}
