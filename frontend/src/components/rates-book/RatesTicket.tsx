import { type Signal, useSignal } from "@preact/signals-react";
import {
  errorText,
  INPUT,
  money,
  OFF_BUTTON,
  premium,
  signClass,
} from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  useBookRatesTradeMutation,
  useGetRatesCatalogueQuery,
  usePriceRatesProductMutation,
} from "@veta/frontend/store/ratesBookApi.ts";
import type {
  BookTradeRequest,
  RateIndex,
  RatesProduct,
  RatesQuote,
  TradeSide,
} from "@veta/frontend/types/ratesBook.ts";

type Kind = "irs" | "swaption" | "cap" | "floor" | "bond-option" | "strategy";
type FieldId = "start" | "expiry" | "tenor" | "rate" | "vol" | "coupon" | "notional";

interface Form {
  kind: Signal<Kind>;
  index: Signal<RateIndex>;
  flavour: Signal<string>;
  side: Signal<TradeSide>;
  strategy: Signal<string>;
  fields: Record<FieldId, Signal<string>>;
  counterparty: Signal<string>;
  book: Signal<string>;
  hedge: Signal<boolean>;
}

const n = (s: Signal<string>): number => Number(s.value);
const pct = (s: Signal<string>): number => Number(s.value) / 100;
const notional = (f: Form): number => n(f.fields.notional) * 1_000_000;

interface KindView {
  label: string;
  flavours: { id: string; label: string }[];
  fields: FieldId[];
  rateLabel: string;
  volLabel: string;
  defaults: Partial<Record<FieldId, string>>;
  build: (f: Form) => RatesProduct;
}

const optionTerms = (f: Form) => ({
  expiryYears: n(f.fields.expiry),
  tenorYears: n(f.fields.tenor),
  strike: pct(f.fields.rate),
  vol: pct(f.fields.vol),
  notional: notional(f),
});

const VIEWS: Record<Kind, KindView> = {
  irs: {
    label: "Swap",
    flavours: [
      { id: "pay-fixed", label: "Pay fixed" },
      { id: "receive-fixed", label: "Receive fixed" },
    ],
    fields: ["start", "tenor", "rate", "notional"],
    rateLabel: "Fixed %",
    volLabel: "",
    defaults: { start: "0", tenor: "5", rate: "4.00" },
    build: (f) => ({
      type: "irs",
      index: f.index.value,
      swap: {
        startYears: n(f.fields.start),
        tenorYears: n(f.fields.tenor),
        fixedRate: pct(f.fields.rate),
        direction: f.flavour.value === "receive-fixed" ? "receive-fixed" : "pay-fixed",
        notional: notional(f),
      },
    }),
  },
  swaption: {
    label: "Swaption",
    flavours: [
      { id: "payer", label: "Payer" },
      { id: "receiver", label: "Receiver" },
    ],
    fields: ["expiry", "tenor", "rate", "vol", "notional"],
    rateLabel: "Strike %",
    volLabel: "Black vol %",
    defaults: { expiry: "1", tenor: "5", rate: "4.00", vol: "20" },
    build: (f) => ({
      type: "option",
      index: f.index.value,
      settlement: "physical",
      option: {
        instrument: "swaption",
        side: f.flavour.value === "receiver" ? "receiver" : "payer",
        ...optionTerms(f),
      },
    }),
  },
  cap: {
    label: "Cap",
    flavours: [],
    fields: ["tenor", "rate", "vol", "notional"],
    rateLabel: "Strike %",
    volLabel: "Black vol %",
    defaults: { tenor: "5", rate: "4.50", vol: "25" },
    build: (f) => ({
      type: "option",
      index: f.index.value,
      option: { instrument: "cap", ...optionTerms(f), expiryYears: undefined },
    }),
  },
  floor: {
    label: "Floor",
    flavours: [],
    fields: ["tenor", "rate", "vol", "notional"],
    rateLabel: "Strike %",
    volLabel: "Black vol %",
    defaults: { tenor: "5", rate: "3.50", vol: "25" },
    build: (f) => ({
      type: "option",
      index: f.index.value,
      option: { instrument: "floor", ...optionTerms(f), expiryYears: undefined },
    }),
  },
  "bond-option": {
    label: "Bond option",
    flavours: [
      { id: "call", label: "Call" },
      { id: "put", label: "Put" },
    ],
    fields: ["expiry", "tenor", "rate", "vol", "coupon", "notional"],
    rateLabel: "Strike (price)",
    volLabel: "Price vol %",
    defaults: { expiry: "1", tenor: "9", rate: "99", vol: "6", coupon: "4.50" },
    build: (f) => ({
      type: "option",
      index: f.index.value,
      option: {
        instrument: "bond-option",
        side: f.flavour.value === "put" ? "put" : "call",
        ...optionTerms(f),
        strike: n(f.fields.rate),
        couponRate: pct(f.fields.coupon),
      },
    }),
  },
  strategy: {
    label: "Strategy",
    flavours: [
      { id: "swaption", label: "On swaptions" },
      { id: "capfloor", label: "On caps/floors" },
    ],
    fields: ["expiry", "tenor", "rate", "vol", "notional"],
    rateLabel: "Centre strike %",
    volLabel: "Black vol %",
    defaults: { expiry: "1", tenor: "5", rate: "4.00", vol: "20" },
    build: (f) => ({
      type: "strategy",
      index: f.index.value,
      strategy: {
        family: f.flavour.value === "capfloor" ? "capfloor" : "swaption",
        strategy: f.strategy.value,
        ...optionTerms(f),
      },
    }),
  },
};

const KINDS = Object.keys(VIEWS) as Kind[];
const STRATEGIES = [
  "straddle",
  "strangle",
  "bull-spread",
  "bear-spread",
  "risk-reversal",
  "collar",
  "butterfly",
  "condor",
];
const FALLBACK_INDICES: { index: RateIndex; label: string }[] = [
  { index: "SOFR", label: "USD SOFR" },
  { index: "SONIA", label: "GBP SONIA" },
  { index: "ESTR", label: "EUR €STR" },
];
const FALLBACK_BOOKS = ["RATES-SWAPS", "RATES-VOL", "RATES-HEDGE"];

const FIELD_LABELS: Record<FieldId, (v: KindView) => string> = {
  start: () => "Start (yrs fwd)",
  expiry: () => "Expiry (yrs)",
  tenor: () => "Tenor (yrs)",
  rate: (v) => v.rateLabel,
  vol: (v) => v.volLabel,
  coupon: () => "Coupon %",
  notional: () => "Notional (m)",
};

function useForm(): Form {
  return {
    kind: useSignal<Kind>("swaption"),
    index: useSignal<RateIndex>("SOFR"),
    flavour: useSignal("payer"),
    side: useSignal<TradeSide>("buy"),
    strategy: useSignal("straddle"),
    fields: {
      start: useSignal("0"),
      expiry: useSignal("1"),
      tenor: useSignal("5"),
      rate: useSignal("4.00"),
      vol: useSignal("20"),
      coupon: useSignal("4.50"),
      notional: useSignal("100"),
    },
    counterparty: useSignal(""),
    book: useSignal(""),
    hedge: useSignal(false),
  };
}

function pickKind(f: Form, kind: Kind) {
  const view = VIEWS[kind];
  f.kind.value = kind;
  f.flavour.value = view.flavours[0]?.id ?? "";
  for (const [id, value] of Object.entries(view.defaults)) f.fields[id as FieldId].value = value;
}

const request = (f: Form): BookTradeRequest => ({
  product: VIEWS[f.kind.value].build(f),
  side: f.side.value,
  ...(f.counterparty.value.trim() ? { counterparty: f.counterparty.value.trim() } : {}),
  ...(f.book.value ? { book: f.book.value } : {}),
  deltaHedge: f.hedge.value,
});

function Choice<T extends string>({
  options,
  value,
  label,
  testId,
}: {
  options: { id: T; label: string }[];
  value: Signal<T>;
  label: string;
  testId: string;
}) {
  if (options.length < 2) return null;
  return (
    <div className="flex gap-1" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          data-testid={`${testId}-${o.id}`}
          aria-pressed={value.value === o.id}
          onClick={() => {
            value.value = o.id;
          }}
          className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
            value.value === o.id ? "bg-blue-700 text-white" : OFF_BUTTON
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function KindPicker({ f, onPick }: { f: Form; onPick: () => void }) {
  return (
    <div className="grid grid-cols-3 gap-1" role="group" aria-label="Product">
      {KINDS.map((k) => (
        <button
          key={k}
          type="button"
          data-testid={`rates-kind-${k}`}
          aria-pressed={f.kind.value === k}
          onClick={() => {
            pickKind(f, k);
            onPick();
          }}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            f.kind.value === k ? "bg-blue-900 text-blue-100" : OFF_BUTTON
          }`}
        >
          {VIEWS[k].label}
        </button>
      ))}
    </div>
  );
}

function Fields({ f }: { f: Form }) {
  const view = VIEWS[f.kind.value];
  return (
    <div className="grid grid-cols-3 gap-2">
      {view.fields.map((id) => (
        <label key={id} className="flex flex-col gap-1">
          <span className="text-label">{FIELD_LABELS[id](view)}</span>
          <input
            type="number"
            className={INPUT}
            value={f.fields[id].value}
            data-testid={`rates-${id}`}
            onChange={(e) => {
              f.fields[id].value = e.target.value;
            }}
          />
        </label>
      ))}
    </div>
  );
}

function Booking({ f, books }: { f: Form; books: string[] }) {
  return (
    <div className="grid grid-cols-3 items-end gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-label">Counterparty</span>
        <input
          className={INPUT}
          value={f.counterparty.value}
          placeholder="Street"
          data-testid="rates-counterparty"
          onChange={(e) => {
            f.counterparty.value = e.target.value;
          }}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-label">Book</span>
        <select
          className={INPUT}
          value={f.book.value}
          data-testid="rates-book-select"
          onChange={(e) => {
            f.book.value = e.target.value;
          }}
        >
          <option value="">Default</option>
          {books.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1 pb-1 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={f.hedge.value}
          data-testid="rates-hedge"
          onChange={(e) => {
            f.hedge.value = e.target.checked;
          }}
        />
        Delta hedge
      </label>
    </div>
  );
}

const GREEKS: { key: "delta" | "dv01" | "vega" | "theta"; label: string }[] = [
  { key: "delta", label: "Delta /bp" },
  { key: "dv01", label: "DV01" },
  { key: "vega", label: "Vega /pt" },
  { key: "theta", label: "Theta /day" },
];

function QuoteView({ q }: { q: RatesQuote }) {
  return (
    <div
      className="flex flex-col gap-2 rounded border border-divider p-2"
      data-testid="rates-quote"
    >
      <div className="font-semibold text-secondary">{q.description}</div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="PV (our side)" value={money(q.mark.pv)} className={signClass(q.mark.pv)} />
        <Stat label="Premium" value={premium(q.mark.premium, q.mark.premiumUnit)} />
        <Stat label="Status" value={q.mark.matured ? "Expired" : "Live"} />
        {GREEKS.map((g) => (
          <Stat key={g.key} label={g.label} value={money(q.mark[g.key])} />
        ))}
      </div>
      {q.hedge && (
        <div className="text-[11px] text-muted" data-testid="rates-hedge-suggestion">
          Delta hedge: {q.hedge.description}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-label">{label}</span>
      <span className={`font-mono ${className ?? ""}`}>{value}</span>
    </div>
  );
}

function Actions({ busy, onPreview }: { busy: boolean; onPreview: () => void }) {
  return (
    <div className="flex gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onPreview}
        data-testid="rates-preview-btn"
        className="flex-1 rounded bg-panel py-1.5 text-xs font-semibold text-default disabled:opacity-50"
      >
        Price
      </button>
      <button
        type="submit"
        disabled={busy}
        data-testid="rates-book-btn"
        className="flex-1 rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
      >
        Book trade
      </button>
    </div>
  );
}

const SIDES: { id: TradeSide; label: string }[] = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];

function Terms({ f, onChange }: { f: Form; onChange: () => void }) {
  const { data } = useGetRatesCatalogueQuery();
  const indices = data
    ? data.indices.map((i) => ({ index: i.index, label: `${i.currency} ${i.label}` }))
    : FALLBACK_INDICES;
  const view = VIEWS[f.kind.value];
  return (
    <>
      <KindPicker f={f} onPick={onChange} />
      <Choice
        options={indices.map((i) => ({ id: i.index, label: i.label }))}
        value={f.index}
        label="Index"
        testId="rates-index"
      />
      <Choice options={view.flavours} value={f.flavour} label="Type" testId="rates-flavour" />
      {f.kind.value !== "irs" && (
        <Choice options={SIDES} value={f.side} label="Side" testId="rates-side" />
      )}
      {f.kind.value === "strategy" && (
        <select
          className={INPUT}
          value={f.strategy.value}
          data-testid="rates-strategy"
          onChange={(e) => {
            f.strategy.value = e.target.value;
          }}
        >
          {STRATEGIES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      )}
      <Fields f={f} />
      <Booking f={f} books={data?.books ?? FALLBACK_BOOKS} />
    </>
  );
}

export function RatesTicket() {
  const f = useForm();
  const quote = useSignal<RatesQuote | null>(null);
  const booked = useSignal<string | null>(null);
  const [price, priceState] = usePriceRatesProductMutation();
  const [book, bookState] = useBookRatesTradeMutation();
  const error = priceState.error ?? bookState.error;

  async function onPreview() {
    booked.value = null;
    quote.value = await price(request(f))
      .unwrap()
      .catch(() => null);
  }

  async function onBook(e: React.FormEvent) {
    e.preventDefault();
    const res = await book(request(f))
      .unwrap()
      .catch(() => null);
    booked.value = res ? `Booked ${res.trades.map((t) => t.tradeId).join(" + ")}` : null;
  }

  return (
    <form onSubmit={onBook} className="flex flex-col gap-2" noValidate data-testid="rates-ticket">
      <Terms
        f={f}
        onChange={() => {
          quote.value = null;
        }}
      />
      <Actions busy={priceState.isLoading || bookState.isLoading} onPreview={onPreview} />
      {error && (
        <p className="text-[10px] text-red-400" role="alert">
          Error: {errorText(error)}
        </p>
      )}
      {booked.value && (
        <p className="text-[11px] text-emerald-400" data-testid="rates-booked">
          {booked.value}
        </p>
      )}
      {quote.value && <QuoteView q={quote.value} />}
    </form>
  );
}
