import { type Signal, useSignal } from "@preact/signals-react";
import { INPUT, OFF_BUTTON } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useGetRatesCatalogueQuery } from "@veta/frontend/store/ratesBookApi.ts";
import type { RateIndex, RatesProduct } from "@veta/frontend/types/ratesBook.ts";

export type Kind = "irs" | "swaption" | "cap" | "floor" | "bond-option" | "strategy";
export type Exercise = "european" | "bermudan-annual" | "bermudan-semi";
type FieldId = "start" | "expiry" | "tenor" | "rate" | "vol" | "coupon" | "notional";

/** The product's terms; the ticket and the RFQ request add their own fields around them. */
export interface ProductForm {
  kind: Signal<Kind>;
  index: Signal<RateIndex>;
  flavour: Signal<string>;
  strategy: Signal<string>;
  exercise: Signal<Exercise>;
  fields: Record<FieldId, Signal<string>>;
}

type Form = ProductForm;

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

/** A Bermudan swaption on the form: exercisable from expiry until the swap's final maturity. */
export const isBermudanForm = (f: ProductForm): boolean =>
  f.kind.value === "swaption" && f.exercise.value !== "european";

const EXERCISE_TERMS: Record<Exercise, object> = {
  european: {},
  "bermudan-annual": { exercise: "bermudan", exerciseEveryYears: 1 },
  "bermudan-semi": { exercise: "bermudan", exerciseEveryYears: 0.5 },
};

const EXERCISES: { id: Exercise; label: string }[] = [
  { id: "european", label: "European" },
  { id: "bermudan-annual", label: "Bermudan annual" },
  { id: "bermudan-semi", label: "Bermudan semi" },
];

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
        ...EXERCISE_TERMS[f.exercise.value],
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

const FIELD_LABELS: Record<FieldId, (v: KindView, f: Form) => string> = {
  start: () => "Start (yrs fwd)",
  expiry: (_v, f) => (isBermudanForm(f) ? "Non-call (yrs)" : "Expiry (yrs)"),
  tenor: (_v, f) => (isBermudanForm(f) ? "Tenor after (yrs)" : "Tenor (yrs)"),
  rate: (v) => v.rateLabel,
  vol: (v) => v.volLabel,
  coupon: () => "Coupon %",
  notional: () => "Notional (m)",
};

function pickKind(f: Form, kind: Kind) {
  const view = VIEWS[kind];
  f.kind.value = kind;
  f.flavour.value = view.flavours[0]?.id ?? "";
  for (const [id, value] of Object.entries(view.defaults)) f.fields[id as FieldId].value = value;
}

export function Choice<T extends string>({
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
          <span className="text-label">{FIELD_LABELS[id](view, f)}</span>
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

export function useProductForm(): ProductForm {
  return {
    kind: useSignal<Kind>("swaption"),
    index: useSignal<RateIndex>("SOFR"),
    flavour: useSignal("payer"),
    strategy: useSignal("straddle"),
    exercise: useSignal<Exercise>("european"),
    fields: {
      start: useSignal("0"),
      expiry: useSignal("1"),
      tenor: useSignal("5"),
      rate: useSignal("4.00"),
      vol: useSignal("20"),
      coupon: useSignal("4.50"),
      notional: useSignal("100"),
    },
  };
}

export const buildProduct = (f: ProductForm): RatesProduct => VIEWS[f.kind.value].build(f);

function StrategyPicker({ f }: { f: Form }) {
  if (f.kind.value !== "strategy") return null;
  return (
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
  );
}

/** Product, index, type and terms; `children` goes between the type and the terms. */
export function ProductTerms({
  f,
  onChange,
  children,
}: {
  f: ProductForm;
  onChange: () => void;
  children?: React.ReactNode;
}) {
  const { data } = useGetRatesCatalogueQuery();
  const indices = data
    ? data.indices.map((i) => ({ index: i.index, label: `${i.currency} ${i.label}` }))
    : FALLBACK_INDICES;
  return (
    <>
      <KindPicker f={f} onPick={onChange} />
      <Choice
        options={indices.map((i) => ({ id: i.index, label: i.label }))}
        value={f.index}
        label="Index"
        testId="rates-index"
      />
      <Choice
        options={VIEWS[f.kind.value].flavours}
        value={f.flavour}
        label="Type"
        testId="rates-flavour"
      />
      {f.kind.value === "swaption" && (
        <Choice options={EXERCISES} value={f.exercise} label="Exercise" testId="rates-exercise" />
      )}
      {children}
      <StrategyPicker f={f} />
      <Fields f={f} />
    </>
  );
}
