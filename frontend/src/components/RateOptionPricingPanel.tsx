import { type Signal, useSignal } from "@preact/signals-react";
import {
  defaultVol,
  resetSmile,
  SmileChart,
  SmileControls,
  type SmileKind,
  type SmileState,
  smileRequest,
  useSmileState,
  VEGA_LABEL,
  VOL_UNITS,
  VolTypePicker,
  volLabel,
} from "@veta/frontend/components/RateOptionSmileControls.tsx";
import { RateOptionStrategyBuilder } from "@veta/frontend/components/RateOptionStrategyBuilder.tsx";
import { useGetRateOptionMutation } from "@veta/frontend/store/analyticsApi.ts";
import type {
  CapletRow,
  RateOptionGreeks,
  RateOptionInstrument,
  RateOptionRequest,
  RateOptionResponse,
  RateOptionSide,
  RateOptionVolType,
} from "@veta/frontend/types/analytics.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";

/**
 * Everything that differs between instruments lives in VIEWS, so the components below
 * read labels, units and defaults from it rather than branching on the instrument.
 */
interface InstrumentView {
  label: string;
  sides: RateOptionSide[]; // shown as buttons when there is a choice
  expiry: boolean;
  coupon: boolean;
  tenorLabel: string;
  strikeLabel: string;
  strikeStep: string;
  defaults: { strike: string; vol: string; tenor: string };
  /** Strike as typed (percent or price) to the API's units, and the forward back again. */
  toStrike: (typed: number) => number;
  forwardAsStrike: (forward: number) => string;
  forwardLabel: string;
  formatForward: (forward: number) => string;
  annuityLabel: string;
  move: string;
  capletsLabel: string;
}

const RATE = {
  expiry: false,
  coupon: false,
  strikeLabel: "Strike %",
  strikeStep: "0.05",
  toStrike: (typed: number) => typed / 100,
  forwardAsStrike: (forward: number) => (forward * 100).toFixed(3),
  formatForward: (forward: number) => `${(forward * 100).toFixed(3)}%`,
  annuityLabel: "Annuity",
  move: "1bp",
};

const VIEWS: Record<RateOptionInstrument, InstrumentView> = {
  swaption: {
    ...RATE,
    label: "Swaption",
    sides: ["payer", "receiver"],
    expiry: true,
    tenorLabel: "Swap tenor (yrs)",
    defaults: { strike: "4.00", vol: "20", tenor: "5" },
    forwardLabel: "Fwd swap",
    capletsLabel: "",
  },
  cap: {
    ...RATE,
    label: "Cap",
    sides: ["call"],
    tenorLabel: "Length (yrs)",
    defaults: { strike: "4.00", vol: "25", tenor: "5" },
    forwardLabel: "Cap ATM",
    capletsLabel: "Caplets",
  },
  floor: {
    ...RATE,
    label: "Floor",
    sides: ["put"],
    tenorLabel: "Length (yrs)",
    defaults: { strike: "3.50", vol: "25", tenor: "5" },
    forwardLabel: "Cap ATM",
    capletsLabel: "Floorlets",
  },
  "bond-option": {
    label: "Bond Opt",
    sides: ["call", "put"],
    expiry: true,
    coupon: true,
    tenorLabel: "Bond life (yrs)",
    strikeLabel: "Strike (per 100)",
    strikeStep: "0.25",
    defaults: { strike: "100.00", vol: "6", tenor: "10" },
    toStrike: (typed) => typed,
    forwardAsStrike: (forward) => forward.toFixed(3),
    forwardLabel: "Fwd price",
    formatForward: (forward) => forward.toFixed(3),
    annuityLabel: "DF to expiry",
    move: "1.00",
    capletsLabel: "",
  },
};

const INSTRUMENTS = Object.keys(VIEWS) as RateOptionInstrument[];
const PREMIUM_UNIT: Record<RateOptionResponse["premiumUnit"], string> = {
  bp: "bp",
  per100: "per 100",
};
const SIDE_COLOUR: Record<RateOptionSide, string> = {
  payer: "bg-emerald-800 text-emerald-200",
  call: "bg-emerald-800 text-emerald-200",
  receiver: "bg-red-900 text-red-200",
  put: "bg-red-900 text-red-200",
};

const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const INPUT =
  "rounded border border-divider bg-panel px-2 py-1 text-xs focus:border-blue-500 focus:outline-none";
const OFF_BUTTON = "bg-panel text-muted hover:text-default";

/** The form, as the user typed it. */
interface Form {
  instrument: Signal<RateOptionInstrument>;
  side: Signal<RateOptionSide>;
  expiry: Signal<string>;
  tenor: Signal<string>;
  strike: Signal<string>;
  vol: Signal<string>;
  notionalM: Signal<string>;
  coupon: Signal<string>;
  smile: SmileState;
  volType: Signal<RateOptionVolType>;
}

const kindOf = (instrument: RateOptionInstrument): SmileKind =>
  instrument === "bond-option" ? "bond" : "rates";

const volUnit = (volType: RateOptionVolType, instrument: RateOptionInstrument) =>
  VOL_UNITS[volType][kindOf(instrument)];

/** The API request for the form: rates as decimals, notional in units, extras only where used. */
function requestFor(form: Form): RateOptionRequest {
  const view = VIEWS[form.instrument.value];
  return {
    instrument: form.instrument.value,
    side: form.side.value,
    ...(view.expiry ? { expiryYears: Number(form.expiry.value) } : {}),
    tenorYears: Number(form.tenor.value),
    strike: view.toStrike(Number(form.strike.value)),
    vol: volUnit(form.volType.value, form.instrument.value).toApi(Number(form.vol.value)),
    notional: Number(form.notionalM.value) * 1_000_000,
    ...(view.coupon ? { couponRate: Number(form.coupon.value) / 100 } : {}),
    ...smileRequest(form.smile),
    ...(form.volType.value === "normal" ? { volType: "normal" as const } : {}),
  };
}

function errorMessage(error: unknown): string {
  const data = (error as { data?: { error?: string } } | undefined)?.data;
  return data?.error ?? "Failed to compute, check analytics service.";
}

function Field({
  label,
  value,
  step,
  testId,
}: {
  label: string;
  value: Signal<string>;
  step: string;
  testId: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label">{label}</span>
      <input
        type="number"
        className={INPUT}
        value={value.value}
        step={step}
        min="0"
        data-testid={testId}
        onChange={(e) => {
          value.value = e.target.value;
        }}
      />
    </label>
  );
}

function GreekRow({ label, value, title }: { label: string; value: number; title: string }) {
  const colour = value < 0 ? "text-red-400" : "text-secondary";
  return (
    <div
      className="flex justify-between items-center py-1 border-b border-panel last:border-0"
      title={title}
    >
      <span className="text-muted text-[11px]">{label}</span>
      <span className={`text-[11px] tabular-nums font-mono ${colour}`}>{money(value)}</span>
    </div>
  );
}

function Summary({ r, view }: { r: RateOptionResponse; view: InstrumentView }) {
  return (
    <div className="rounded bg-panel p-3">
      <div className="flex items-baseline justify-between">
        <span className="text-label">Premium</span>
        <span className="text-lg font-bold text-primary tabular-nums font-mono">
          {r.premium.toFixed(2)}
          <span className="ml-1 text-xs text-label">{PREMIUM_UNIT[r.premiumUnit]}</span>
        </span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
        <div>
          <span className="text-muted">PV</span>
          <div className="font-mono text-default">{money(r.price)}</div>
        </div>
        <div>
          <span className="text-muted">{view.forwardLabel}</span>
          <div className="font-mono text-default">{view.formatForward(r.forward)}</div>
        </div>
        <div>
          <span className="text-muted">{view.annuityLabel}</span>
          <div className="font-mono text-default">{r.annuity.toFixed(4)}</div>
        </div>
      </div>
      <VolLines r={r} />
    </div>
  );
}

const OTHER: Record<RateOptionVolType, RateOptionVolType> = {
  lognormal: "normal",
  normal: "lognormal",
};
const OTHER_LABEL: Record<RateOptionVolType, string> = {
  lognormal: "Equivalent normal vol",
  normal: "Equivalent Black vol",
};

/** The vol at the strike (with a smile) and the same price in the other convention. */
function VolLines({ r }: { r: RateOptionResponse }) {
  const format = volUnit(r.volType, r.instrument).format;
  const otherFormat = volUnit(OTHER[r.volType], r.instrument).format;
  return (
    <>
      {r.smile && (
        <div className="mt-2 flex justify-between text-[10px]" data-testid="rate-option-strike-vol">
          <span className="text-muted">Vol at strike (ATM {format(r.vol)})</span>
          <span className="font-mono text-violet-300">{format(r.strikeVol)}</span>
        </div>
      )}
      {r.equivalentVol !== undefined && (
        <div className="mt-1 flex justify-between text-[10px]" data-testid="rate-option-equiv-vol">
          <span className="text-muted">{OTHER_LABEL[r.volType]}</span>
          <span className="font-mono text-default">{otherFormat(r.equivalentVol)}</span>
        </div>
      )}
    </>
  );
}

function Greeks({
  greeks,
  move,
  vegaUnit,
}: {
  greeks: RateOptionGreeks;
  move: string;
  vegaUnit: RateOptionResponse["vegaUnit"];
}) {
  return (
    <div>
      <div className="text-[10px] text-muted uppercase tracking-wide mb-1">Greeks (PV)</div>
      <div className="rounded bg-panel px-3 py-1">
        <GreekRow
          label={`Δ Delta (per ${move} fwd)`}
          value={greeks.delta}
          title="PV change when the forward moves, curve shape otherwise unchanged"
        />
        <GreekRow
          label={`Γ Gamma (per ${move}²)`}
          value={greeks.gamma}
          title="Change in delta for a further move in the forward"
        />
        <GreekRow
          label={`ν Vega (${VEGA_LABEL[vegaUnit]})`}
          value={greeks.vega}
          title="PV change for a rise in volatility (the ATM vol, when a smile is on)"
        />
        <GreekRow
          label="Θ Theta (per day)"
          value={greeks.theta}
          title="Time decay per calendar day, curve held fixed"
        />
        <GreekRow
          label="DV01 (curve +1bp)"
          value={greeks.dv01}
          title="PV change for a parallel +1bp shift of the whole yield curve"
        />
      </div>
    </div>
  );
}

function Caplets({
  rows,
  label,
  formatVol,
}: {
  rows: CapletRow[];
  label: string;
  formatVol: (vol: number) => string;
}) {
  return (
    <div>
      <div className="text-[10px] text-muted uppercase tracking-wide mb-1">
        {label} ({rows.length})
      </div>
      <div className="max-h-40 overflow-y-auto rounded bg-panel">
        <table className="w-full text-[10px] tabular-nums" data-testid="caplet-table">
          <thead className="sticky top-0 bg-panel text-muted">
            <tr>
              <th className="px-2 py-1 text-left font-normal">Reset</th>
              <th className="px-2 py-1 text-right font-normal">Fwd</th>
              <th className="px-2 py-1 text-right font-normal">Vol</th>
              <th className="px-2 py-1 text-right font-normal">PV</th>
            </tr>
          </thead>
          <tbody className="font-mono text-default">
            {rows.map((c) => (
              <tr key={c.resetYears} className="border-t border-divider/40">
                <td className="px-2 py-0.5">{c.resetYears.toFixed(2)}y</td>
                <td className="px-2 py-0.5 text-right">{(c.forward * 100).toFixed(3)}%</td>
                <td className="px-2 py-0.5 text-right">{formatVol(c.vol)}</td>
                <td className="px-2 py-0.5 text-right">{money(c.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Result({ r }: { r: RateOptionResponse }) {
  const view = VIEWS[r.instrument];
  const unit = volUnit(r.volType, r.instrument);
  const caplets = r.caplets ?? [];
  return (
    <div className="space-y-3" data-testid="rate-option-result">
      <Summary r={r} view={view} />
      <Greeks greeks={r.greeks} move={view.move} vegaUnit={r.vegaUnit} />
      {r.smileCurve && (
        <SmileChart
          points={r.smileCurve}
          strikes={[r.strike]}
          formatStrike={view.formatForward}
          formatVol={unit.format}
        />
      )}
      {caplets.length > 0 && (
        <Caplets rows={caplets} label={view.capletsLabel} formatVol={unit.format} />
      )}
      <div className="text-[9px] text-divider text-right">
        Computed {formatUtcTime(r.computedAt)} ·{" "}
        {r.volType === "normal" ? "Bachelier normal vol" : "Black-76 lognormal vol"}
        {r.smile ? ", SABR smile" : ""}
      </div>
    </div>
  );
}

function InstrumentPicker({ form, onPick }: { form: Form; onPick: () => void }) {
  function pick(i: RateOptionInstrument) {
    const view = VIEWS[i];
    form.instrument.value = i;
    form.side.value = view.sides[0] as RateOptionSide;
    form.tenor.value = view.defaults.tenor;
    form.strike.value = view.defaults.strike;
    form.vol.value = defaultVol(form.volType.value, kindOf(i), view.defaults.vol);
    resetSmile(form.smile, kindOf(i));
    onPick();
  }
  return (
    <div className="grid grid-cols-4 gap-1" role="group" aria-label="Instrument">
      {INSTRUMENTS.map((id) => (
        <button
          key={id}
          type="button"
          data-testid={`instrument-${id}`}
          aria-pressed={form.instrument.value === id}
          onClick={() => pick(id)}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            form.instrument.value === id ? "bg-blue-700 text-white" : OFF_BUTTON
          }`}
        >
          {VIEWS[id].label}
        </button>
      ))}
    </div>
  );
}

function SidePicker({ side, sides }: { side: Signal<RateOptionSide>; sides: RateOptionSide[] }) {
  if (sides.length < 2) return null;
  return (
    <div className="grid grid-cols-2 gap-1" role="group" aria-label="Side">
      {sides.map((s) => (
        <button
          key={s}
          type="button"
          data-testid={`side-${s}`}
          aria-pressed={side.value === s}
          onClick={() => {
            side.value = s;
          }}
          className={`rounded py-1 text-[11px] font-semibold capitalize transition-colors ${
            side.value === s ? SIDE_COLOUR[s] : OFF_BUTTON
          }`}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

function Inputs({ form, view }: { form: Form; view: InstrumentView }) {
  const unit = volUnit(form.volType.value, form.instrument.value);
  return (
    <div className="grid grid-cols-3 gap-2">
      {view.expiry && (
        <Field label="Expiry (yrs)" value={form.expiry} step="0.25" testId="ro-expiry" />
      )}
      <Field label={view.tenorLabel} value={form.tenor} step="0.5" testId="ro-tenor" />
      <Field
        label={view.strikeLabel}
        value={form.strike}
        step={view.strikeStep}
        testId="ro-strike"
      />
      <Field
        label={volLabel(unit.label, form.smile.on.value)}
        value={form.vol}
        step={unit.step}
        testId="ro-vol"
      />
      <Field label="Notional (m)" value={form.notionalM} step="1" testId="ro-notional" />
      {view.coupon && <Field label="Coupon %" value={form.coupon} step="0.25" testId="ro-coupon" />}
    </div>
  );
}

function Actions({
  loading,
  result,
  onAtm,
}: {
  loading: boolean;
  result: RateOptionResponse | null;
  onAtm: () => void;
}) {
  return (
    <div className="flex gap-2">
      <button
        type="submit"
        disabled={loading}
        data-testid="rate-option-price-btn"
        className="flex-1 rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
      >
        {loading ? "Computing…" : "Price Option"}
      </button>
      {result && (
        <button
          type="button"
          onClick={onAtm}
          data-testid="rate-option-atm-btn"
          title="Set the strike to the forward, then price again"
          className="rounded bg-panel px-2 text-[11px] text-muted hover:text-default"
        >
          Strike = ATM
        </button>
      )}
    </div>
  );
}

type Mode = "single" | "strategy";
const MODES: { id: Mode; label: string }[] = [
  { id: "single", label: "Single option" },
  { id: "strategy", label: "Strategy" },
];

function ModePicker({ mode }: { mode: Signal<Mode> }) {
  return (
    <div className="grid grid-cols-2 gap-1" role="group" aria-label="Pricing mode">
      {MODES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          data-testid={`rate-option-mode-${id}`}
          aria-pressed={mode.value === id}
          onClick={() => {
            mode.value = id;
          }}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            mode.value === id ? "bg-blue-900 text-blue-100" : OFF_BUTTON
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function RateOptionPricingPanel() {
  const mode = useSignal<Mode>("single");
  return (
    <div
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary"
      data-testid="rate-option-panel"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Rate Options · Black-76 / Bachelier</span>
        <span className="rounded bg-blue-900/40 px-2 py-0.5 text-[10px] text-blue-300">
          vs Nelson-Siegel
        </span>
      </div>
      <ModePicker mode={mode} />
      {mode.value === "single" ? <SingleOption /> : <RateOptionStrategyBuilder />}
    </div>
  );
}

function SingleOption() {
  const form: Form = {
    instrument: useSignal<RateOptionInstrument>("swaption"),
    side: useSignal<RateOptionSide>("payer"),
    expiry: useSignal("1"),
    tenor: useSignal(VIEWS.swaption.defaults.tenor),
    strike: useSignal(VIEWS.swaption.defaults.strike),
    vol: useSignal(VIEWS.swaption.defaults.vol),
    notionalM: useSignal("10"),
    coupon: useSignal("4.50"),
    smile: useSmileState(),
    volType: useSignal<RateOptionVolType>("lognormal"),
  };
  const result = useSignal<RateOptionResponse | null>(null);
  const [price, { isLoading, error }] = useGetRateOptionMutation();
  const view = VIEWS[form.instrument.value];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      result.value = await price(requestFor(form)).unwrap();
    } catch {
      /* error shown below */
    }
  }

  function strikeAtForward() {
    const r = result.value;
    if (r) form.strike.value = VIEWS[r.instrument].forwardAsStrike(r.forward);
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2" noValidate>
        <InstrumentPicker
          form={form}
          onPick={() => {
            result.value = null;
          }}
        />
        <SidePicker side={form.side} sides={view.sides} />
        <Inputs form={form} view={view} />
        <VolTypePicker
          volType={form.volType.value}
          testId="ro"
          onPick={(volType) => {
            form.volType.value = volType;
            const kind = kindOf(form.instrument.value);
            form.vol.value = defaultVol(volType, kind, view.defaults.vol);
            result.value = null;
          }}
        />
        <SmileControls state={form.smile} testId="ro" />
        <Actions loading={isLoading} result={result.value} onAtm={strikeAtForward} />
        {error && (
          <p className="text-red-400 text-[10px]" role="alert">
            Error: {errorMessage(error)}
          </p>
        )}
      </form>

      {result.value ? (
        <Result r={result.value} />
      ) : (
        <div className="flex flex-1 items-center justify-center text-divider text-[11px]">
          Choose an instrument and click Price Option
        </div>
      )}
    </div>
  );
}
