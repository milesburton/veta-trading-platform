/**
 * Rates product catalogue: the term sheet for each bookable rates product, a one-line
 * description, and a mark priced by the analytics service (see rates-pricer.ts).
 * See platform/rates-book in the docs for conventions and limitations.
 */

export type RateIndex = "SOFR" | "SONIA" | "ESTR";

export interface IndexConvention {
  index: RateIndex;
  currency: "USD" | "GBP" | "EUR";
  label: string;
  dayCount: string;
  fixedFrequency: 1 | 2 | 4;
  spotLagDays: number;
}

export const RATE_INDICES: Record<RateIndex, IndexConvention> = {
  SOFR: {
    index: "SOFR",
    currency: "USD",
    label: "SOFR",
    dayCount: "ACT/360",
    fixedFrequency: 1,
    spotLagDays: 2,
  },
  SONIA: {
    index: "SONIA",
    currency: "GBP",
    label: "SONIA",
    dayCount: "ACT/365F",
    fixedFrequency: 1,
    spotLagDays: 0,
  },
  ESTR: {
    index: "ESTR",
    currency: "EUR",
    label: "€STR",
    dayCount: "ACT/360",
    fixedFrequency: 1,
    spotLagDays: 2,
  },
};

export const RATES_BOOKS = ["RATES-SWAPS", "RATES-VOL", "RATES-HEDGE"] as const;

/** Swap terms, as the analytics /swap endpoint takes them (fixed frequency from the index). */
export interface SwapTerms {
  startYears: number;
  tenorYears: number;
  fixedRate: number;
  direction: "pay-fixed" | "receive-fixed";
  notional: number;
}

/** The analytics /rate-option request; fields this service does not read pass straight through. */
export interface OptionTerms {
  instrument: "swaption" | "cap" | "floor" | "bond-option";
  side?: "payer" | "receiver" | "call" | "put";
  expiryYears?: number;
  tenorYears: number;
  strike: number;
  vol: number;
  notional?: number;
  couponRate?: number;
  /** Swaptions: Bermudan exercise from expiryYears, every exerciseEveryYears (1 or 0.5). */
  exercise?: "european" | "bermudan";
  exerciseEveryYears?: number;
  [passThrough: string]: unknown;
}

export const isBermudan = (o: Pick<OptionTerms, "exercise">): boolean => o.exercise === "bermudan";

/**
 * A Bermudan's exercise dates in years from today: from expiryYears, every exerciseEveryYears,
 * before the co-terminal maturity (expiryYears + tenorYears). Mirrors the analytics schedule.
 */
export function bermudanSchedule(o: OptionTerms): number[] {
  const first = Number(o.expiryYears);
  const every = Number(o.exerciseEveryYears ?? 1);
  const count = Math.max(1, Math.ceil(o.tenorYears / every - 1e-9));
  return Array.from({ length: count }, (_, i) => first + i * every);
}

/** The analytics /rate-option-strategy request. */
export interface StrategyTerms {
  family: "swaption" | "capfloor" | "bond";
  strategy: string;
  expiryYears?: number;
  tenorYears: number;
  strike: number;
  vol: number;
  notional?: number;
  [passThrough: string]: unknown;
}

export type RatesProduct =
  | { type: "irs"; index: RateIndex; swap: SwapTerms }
  | { type: "option"; index: RateIndex; settlement?: "physical" | "cash"; option: OptionTerms }
  | { type: "strategy"; index: RateIndex; strategy: StrategyTerms };

interface Greeks {
  delta: number;
  vega: number;
  theta: number;
  dv01: number;
}

/** The parts of the analytics responses a mark needs. */
export interface Pricer {
  swap(req: SwapTerms & { fixedFrequency: number }): Promise<{
    parRate: number;
    pv: number;
    dv01: number;
    pv01: number;
    theta: number;
  }>;
  option(req: OptionTerms): Promise<{
    price: number;
    premium: number;
    premiumUnit: "bp" | "per100";
    greeks: Greeks;
    equivalentVol?: number; // the same price in the other vol convention, single options only
  }>;
  strategy(
    req: StrategyTerms
  ): Promise<{ price: number; premium: number; premiumUnit: "bp" | "per100"; greeks: Greeks }>;
}

export type TradeSide = "buy" | "sell";

/** A mark for one unit of the product as specified (long the option, or the swap direction). */
export interface ProductMark {
  pv: number;
  premium: number; // bp of notional, or per 100 for bond options; equals the fixed rate's par for swaps
  premiumUnit: "bp" | "per100" | "rate";
  delta: number; // PV change for +1bp in the underlying forward
  dv01: number;
  vega: number;
  theta: number;
  matured: boolean;
}

const DAY = 1 / 365;

const ZERO_MARK: ProductMark = {
  pv: 0,
  premium: 0,
  premiumUnit: "bp",
  delta: 0,
  dv01: 0,
  vega: 0,
  theta: 0,
  matured: true,
};

const swapRequest = (index: RateIndex, swap: SwapTerms) => ({
  ...swap,
  fixedFrequency: RATE_INDICES[index].fixedFrequency,
});

async function markSwap(pricer: Pricer, index: RateIndex, swap: SwapTerms): Promise<ProductMark> {
  const r = await pricer.swap(swapRequest(index, swap));
  return {
    pv: r.pv,
    premium: r.parRate,
    premiumUnit: "rate",
    delta: -r.pv01,
    dv01: r.dv01,
    vega: 0,
    theta: r.theta,
    matured: false,
  };
}

const optionMark = (r: Awaited<ReturnType<Pricer["option"]>>): ProductMark => ({
  pv: r.price,
  premium: r.premium,
  premiumUnit: r.premiumUnit,
  delta: r.greeks.delta,
  dv01: r.greeks.dv01,
  vega: r.greeks.vega,
  theta: r.greeks.theta,
  matured: false,
});

/** Ages a swap: a forward start comes closer, then the remaining tenor runs down. */
function agedSwap(p: Irs, years: number): Irs | null {
  const { swap } = p;
  const end = swap.startYears + swap.tenorYears - years;
  if (end < 0.25) return null;
  const startYears = Math.max(0, swap.startYears - years);
  return { ...p, swap: { ...swap, startYears, tenorYears: end - startYears } };
}

interface Window {
  expiryYears?: number;
  tenorYears: number;
}

const RUNS_DOWN_TENOR = new Set(["cap", "floor", "capfloor"]);

function runDownTenor<T extends Window>(terms: T, years: number): T | null {
  const tenorYears = terms.tenorYears - years;
  return tenorYears < 0.5 ? null : { ...terms, tenorYears };
}

function closerExpiry<T extends Window>(terms: T, years: number): T | null {
  const expiryYears = Number(terms.expiryYears) - years;
  return expiryYears < DAY ? null : { ...terms, expiryYears };
}

/** Ages an option window; null once it has expired (or, for a cap, run off). */
function agedWindow<T extends Window>(kind: string, terms: T, years: number): T | null {
  return RUNS_DOWN_TENOR.has(kind) ? runDownTenor(terms, years) : closerExpiry(terms, years);
}

/**
 * Ages a Bermudan: dates that have passed drop off, the next one becomes the expiry and the
 * tenor runs from it to the same final maturity. Null once the last date has passed.
 */
function agedBermudan(o: OptionTerms, years: number): OptionTerms | null {
  const maturity = Number(o.expiryYears) + o.tenorYears;
  const next = bermudanSchedule(o).find((d) => d - years >= DAY);
  if (next === undefined) return null;
  return { ...o, expiryYears: next - years, tenorYears: maturity - next };
}

const agedOption = (o: OptionTerms, years: number): OptionTerms | null =>
  isBermudan(o) ? agedBermudan(o, years) : agedWindow(o.instrument, o, years);

/** The swap window whose rate drives an option: from expiry, or from today for caps. */
const optionWindow = (kind: string, terms: Window): SwapWindow => ({
  startYears: RUNS_DOWN_TENOR.has(kind) ? 0 : Number(terms.expiryYears),
  tenorYears: terms.tenorYears,
});

interface SwapWindow {
  startYears: number;
  tenorYears: number;
}

type Irs = Extract<RatesProduct, { type: "irs" }>;
type Opt = Extract<RatesProduct, { type: "option" }>;
type Strat = Extract<RatesProduct, { type: "strategy" }>;

/** What each product type needs: ageing, a mark, a description and its underlying window. */
interface ProductKind<P> {
  age: (p: P, years: number) => P | null;
  mark: (pricer: Pricer, p: P) => Promise<ProductMark>;
  describe: (index: string, p: P) => string;
  window: (p: P) => SwapWindow;
}

const pct = (rate: number, dp = 2): string => `${(rate * 100).toFixed(dp)}%`;

const years = (n: number | undefined): string => `${Number(n)}y`;

const windowLabel = (expiry: number | undefined, tenor: number): string =>
  expiry ? `${years(expiry)}×${years(tenor)}` : years(tenor);

const notionalLabel = (n: number | undefined): string => shortAmount(n ?? 10_000_000);

/** 100m, 2.5bn, 250k */
export function shortAmount(n: number): string {
  const units: [number, string][] = [
    [1e9, "bn"],
    [1e6, "m"],
    [1e3, "k"],
  ];
  const unit = units.find(([size]) => Math.abs(n) >= size);
  return unit ? `${Number((n / unit[0]).toFixed(2))}${unit[1]}` : String(n);
}

function describeSwap(index: string, { swap }: Irs): string {
  const dir = swap.direction === "pay-fixed" ? "pay fixed" : "receive fixed";
  const start = swap.startYears > 0 ? swap.startYears : undefined;
  return `${index} ${windowLabel(start, swap.tenorYears)} OIS, ${dir} ${pct(swap.fixedRate, 3)}, ${shortAmount(swap.notional)}`;
}

const sideLabel = (o: OptionTerms): string => (o.side === "receiver" ? "receiver" : "payer");

/** "1y×5y payer", or for a Bermudan the market's "10nc2 payer Bermudan (annual)". */
function swaptionLabel(o: OptionTerms): string {
  if (!isBermudan(o)) return `${windowLabel(o.expiryYears, o.tenorYears)} ${sideLabel(o)}`;
  const first = Number(o.expiryYears);
  const every = Number(o.exerciseEveryYears ?? 1) === 0.5 ? "semi-annual" : "annual";
  return `${first + o.tenorYears}nc${first} ${sideLabel(o)} Bermudan (${every})`;
}

const OPTION_DESCRIPTIONS: Record<Opt["option"]["instrument"], (index: string, p: Opt) => string> =
  {
    swaption: (index, { option: o, settlement }) =>
      `${index} ${swaptionLabel(o)} swaption, ${pct(o.strike)} strike, ${settlement ?? "physical"}, ${notionalLabel(o.notional)}`,
    cap: (index, { option: o }) =>
      `${index} ${years(o.tenorYears)} cap, ${pct(o.strike)} strike, ${notionalLabel(o.notional)}`,
    floor: (index, { option: o }) =>
      `${index} ${years(o.tenorYears)} floor, ${pct(o.strike)} strike, ${notionalLabel(o.notional)}`,
    "bond-option": (_index, { option: o }) =>
      `${years(o.expiryYears)} ${o.side === "put" ? "put" : "call"} on ${years(o.tenorYears)} ${pct(o.couponRate ?? 0.045)} bond, strike ${o.strike.toFixed(2)}, ${notionalLabel(o.notional)}`,
  };

const FAMILY_NAMES: Record<string, string> = {
  swaption: "swaption",
  capfloor: "cap/floor",
  bond: "bond option",
};

function describeStrategy(index: string, { strategy: t }: Strat): string {
  const strike = t.family === "bond" ? t.strike.toFixed(2) : pct(t.strike);
  const window =
    t.family === "capfloor" ? years(t.tenorYears) : windowLabel(t.expiryYears, t.tenorYears);
  return `${index} ${window} ${FAMILY_NAMES[t.family]} ${t.strategy}, ${strike}, ${notionalLabel(t.notional)}`;
}

const KINDS: { irs: ProductKind<Irs>; option: ProductKind<Opt>; strategy: ProductKind<Strat> } = {
  irs: {
    age: agedSwap,
    mark: (pricer, p) => markSwap(pricer, p.index, p.swap),
    describe: describeSwap,
    window: (p) => p.swap,
  },
  option: {
    age: (p, y) => {
      const option = agedOption(p.option, y);
      return option ? { ...p, option } : null;
    },
    mark: async (pricer, p) => optionMark(await pricer.option(p.option)),
    describe: (index, p) => OPTION_DESCRIPTIONS[p.option.instrument](index, p),
    window: (p) => optionWindow(p.option.instrument, p.option),
  },
  strategy: {
    age: (p, y) => {
      const strategy = agedWindow(p.strategy.family, p.strategy, y);
      return strategy ? { ...p, strategy } : null;
    },
    mark: async (pricer, p) => optionMark(await pricer.strategy(p.strategy)),
    describe: describeStrategy,
    window: (p) => optionWindow(p.strategy.family, p.strategy),
  },
};

const kindOf = (p: RatesProduct): ProductKind<RatesProduct> =>
  KINDS[p.type] as unknown as ProductKind<RatesProduct>;

/** Marks the product `years` after booking, on today's curve. */
export async function markProduct(
  pricer: Pricer,
  product: RatesProduct,
  years = 0
): Promise<ProductMark> {
  const kind = kindOf(product);
  const aged = kind.age(product, years);
  return aged ? kind.mark(pricer, aged) : ZERO_MARK;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const TERMS_KEY: Record<RatesProduct["type"], string> = {
  irs: "swap",
  option: "option",
  strategy: "strategy",
};

const SETTLEMENTS: unknown[] = [undefined, "physical", "cash"];

const SHAPE_CHECKS: ((p: Record<string, unknown>) => string | null)[] = [
  (p) =>
    Object.hasOwn(TERMS_KEY, String(p.type))
      ? null
      : "product.type must be one of irs, option, strategy",
  (p) =>
    Object.hasOwn(RATE_INDICES, String(p.index)) ? null : "index must be one of SOFR, SONIA, ESTR",
  (p) => (SETTLEMENTS.includes(p.settlement) ? null : "settlement must be physical or cash"),
  (p) => {
    const key = TERMS_KEY[p.type as RatesProduct["type"]];
    return isObject(p[key]) ? null : `${key} terms are required`;
  },
];

/**
 * Checks the shape of a product: type, index, settlement and that it has terms. The terms
 * themselves are checked by the analytics pricer, whose message comes back as a 400.
 */

export function validateProduct(product: unknown): string | null {
  if (!isObject(product)) return "product is required";
  return SHAPE_CHECKS.reduce<string | null>((problem, check) => problem ?? check(product), null);
}

/** e.g. "Buy USD SOFR 1y×5y payer swaption, 4.00% strike, physical, 100m" */
export function describeProduct(product: RatesProduct, side: TradeSide): string {
  const conv = RATE_INDICES[product.index];
  const body = kindOf(product).describe(`${conv.currency} ${conv.label}`, product);
  if (product.type === "irs") return body;
  return `${side === "buy" ? "Buy" : "Sell"} ${body}`;
}

/** A par swap on `window`, per unit notional, paying fixed. */
async function parSwapPerUnit(pricer: Pricer, index: RateIndex, window: SwapWindow) {
  const unitSwap = (fixedRate: number) =>
    pricer.swap(swapRequest(index, { ...window, fixedRate, direction: "pay-fixed", notional: 1 }));
  return unitSwap((await unitSwap(0)).parRate);
}

/**
 * A par swap that offsets `dv01` (the position's, sign included) on the product's underlying
 * window, or null when there is nothing to hedge (swaps, or a hedge under 1,000 notional).
 */
export async function deltaHedge(
  pricer: Pricer,
  product: RatesProduct,
  dv01: number
): Promise<RatesProduct | null> {
  if (product.type === "irs") return null;
  const window = kindOf(product).window(product);
  const unit = await parSwapPerUnit(pricer, product.index, window);
  const notional = Math.round(Math.abs(dv01 / unit.dv01) / 1_000) * 1_000;
  if (notional === 0) return null;
  const direction = dv01 > 0 ? "receive-fixed" : "pay-fixed";
  return {
    type: "irs",
    index: product.index,
    swap: { ...window, fixedRate: unit.parRate, direction, notional },
  };
}
