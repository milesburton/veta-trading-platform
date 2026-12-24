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
import { useGetRateOptionStrategyMutation } from "@veta/frontend/store/analyticsApi.ts";
import type {
  PayoffPoint,
  RateOptionFamily,
  RateOptionGreeks,
  RateOptionStrategyId,
  RateOptionStrategyRequest,
  RateOptionStrategyResponse,
  RateOptionVolType,
  StrategyLegKind,
  StrategyLegResult,
} from "@veta/frontend/types/analytics.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";

/** Labels, units and defaults per family, so the components below never branch on it. */
interface FamilyView {
  label: string;
  expiry: boolean;
  coupon: boolean;
  tenorLabel: string;
  strikeLabel: string;
  widthLabel: string;
  strikeStep: string;
  widthStep: string;
  kinds: Record<StrategyLegKind, string>;
  defaults: { strike: string; width: string; vol: string; tenor: string };
  /** Typed strike (percent or price) and width (bp or points) to the API's units, and back. */
  toStrike: (typed: number) => number;
  toWidth: (typed: number) => number;
  showStrike: (strike: number) => string;
  move: string;
}

const RATE = {
  expiry: false,
  coupon: false,
  strikeLabel: "Centre strike %",
  widthLabel: "Width (bp)",
  strikeStep: "0.05",
  widthStep: "5",
  defaults: { strike: "4.00", width: "50", vol: "20", tenor: "5" },
  toStrike: (typed: number) => typed / 100,
  toWidth: (typed: number) => typed / 10_000,
  showStrike: (strike: number) => `${(strike * 100).toFixed(3)}%`,
  move: "1bp",
};

const FAMILIES: Record<RateOptionFamily, FamilyView> = {
  swaption: {
    ...RATE,
    label: "Swaptions",
    expiry: true,
    tenorLabel: "Swap tenor (yrs)",
    kinds: { up: "Payer", down: "Receiver" },
  },
  capfloor: {
    ...RATE,
    label: "Caps / Floors",
    tenorLabel: "Length (yrs)",
    kinds: { up: "Cap", down: "Floor" },
    defaults: { ...RATE.defaults, vol: "25" },
  },
  bond: {
    label: "Bond options",
    expiry: true,
    coupon: true,
    tenorLabel: "Bond life (yrs)",
    strikeLabel: "Centre strike (per 100)",
    widthLabel: "Width (points)",
    strikeStep: "0.25",
    widthStep: "0.25",
    kinds: { up: "Call", down: "Put" },
    defaults: { strike: "100.00", width: "2", vol: "6", tenor: "10" },
    toStrike: (typed) => typed,
    toWidth: (typed) => typed,
    showStrike: (strike) => strike.toFixed(2),
    move: "1.00",
  },
};

const FAMILY_IDS = Object.keys(FAMILIES) as RateOptionFamily[];

const same = (label: string): Record<RateOptionFamily, string> => ({
  swaption: label,
  capfloor: label,
  bond: label,
});

/** Mirrors the backend's templates; the response carries the label it priced. */
const STRATEGIES: { id: RateOptionStrategyId; label: Record<RateOptionFamily, string> }[] = [
  { id: "straddle", label: same("Straddle") },
  { id: "strangle", label: same("Strangle") },
  {
    id: "bull-spread",
    label: { swaption: "Payer spread", capfloor: "Cap spread", bond: "Bull call spread" },
  },
  {
    id: "bear-spread",
    label: { swaption: "Receiver spread", capfloor: "Floor spread", bond: "Bear put spread" },
  },
  {
    id: "risk-reversal",
    label: {
      swaption: "Risk reversal (long payer)",
      capfloor: "Collar (long cap, short floor)",
      bond: "Risk reversal (long call)",
    },
  },
  {
    id: "collar",
    label: {
      swaption: "Risk reversal (long receiver)",
      capfloor: "Reverse collar (long floor, short cap)",
      bond: "Collar (long put, short call)",
    },
  },
  { id: "butterfly", label: same("Butterfly") },
  { id: "condor", label: same("Condor") },
  { id: "ratio-spread", label: same("Ratio spread (1×2)") },
  { id: "custom", label: same("Custom legs") },
];

const PREMIUM_UNIT: Record<RateOptionStrategyResponse["premiumUnit"], string> = {
  bp: "bp",
  per100: "per 100",
};

const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const INPUT =
  "rounded border border-divider bg-panel px-2 py-1 text-xs focus:border-blue-500 focus:outline-none";
const OFF_BUTTON = "bg-panel text-muted hover:text-default";
const SMALL_BUTTON = "rounded bg-panel px-2 py-1 text-[11px] text-muted hover:text-default";

/** One custom leg as typed. */
interface LegDraft {
  id: number;
  kind: StrategyLegKind;
  strike: string;
  quantity: string;
}

let nextLegId = 0;
const newLeg = (kind: StrategyLegKind, strike: string, quantity = "1"): LegDraft => {
  nextLegId += 1;
  return { id: nextLegId, kind, strike, quantity };
};

/** Four even columns: option, strike, quantity, remove. */
const LEG_ROW = "grid grid-cols-4 gap-1";

interface Form {
  family: Signal<RateOptionFamily>;
  strategy: Signal<RateOptionStrategyId>;
  expiry: Signal<string>;
  tenor: Signal<string>;
  strike: Signal<string>;
  width: Signal<string>;
  vol: Signal<string>;
  notionalM: Signal<string>;
  coupon: Signal<string>;
  legs: Signal<LegDraft[]>;
  smile: SmileState;
  volType: Signal<RateOptionVolType>;
}

const kindOf = (family: RateOptionFamily): SmileKind => (family === "bond" ? "bond" : "rates");

const volUnit = (volType: RateOptionVolType, family: RateOptionFamily) =>
  VOL_UNITS[volType][kindOf(family)];

function requestFor(form: Form): RateOptionStrategyRequest {
  const view = FAMILIES[form.family.value];
  const custom = form.strategy.value === "custom";
  return {
    family: form.family.value,
    strategy: form.strategy.value,
    ...(view.expiry ? { expiryYears: Number(form.expiry.value) } : {}),
    tenorYears: Number(form.tenor.value),
    strike: view.toStrike(Number(form.strike.value)),
    ...(custom ? {} : { width: view.toWidth(Number(form.width.value)) }),
    vol: volUnit(form.volType.value, form.family.value).toApi(Number(form.vol.value)),
    notional: Number(form.notionalM.value) * 1_000_000,
    ...(view.coupon ? { couponRate: Number(form.coupon.value) / 100 } : {}),
    ...smileRequest(form.smile),
    ...(form.volType.value === "normal" ? { volType: "normal" as const } : {}),
    ...(custom
      ? {
          legs: form.legs.value.map((leg) => ({
            kind: leg.kind,
            strike: view.toStrike(Number(leg.strike)),
            quantity: Number(leg.quantity),
          })),
        }
      : {}),
  };
}

/** A priced leg as an editable draft, strike back in the units the user types. */
function draftFor(leg: StrategyLegResult, family: RateOptionFamily): LegDraft {
  const typed = family === "bond" ? leg.strike : leg.strike * 100;
  return newLeg(leg.kind, typed.toFixed(3), String(leg.quantity));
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

function FamilyPicker({ form, onPick }: { form: Form; onPick: () => void }) {
  function pick(family: RateOptionFamily) {
    const { defaults } = FAMILIES[family];
    form.family.value = family;
    form.tenor.value = defaults.tenor;
    form.strike.value = defaults.strike;
    form.width.value = defaults.width;
    form.vol.value = defaultVol(form.volType.value, kindOf(family), defaults.vol);
    form.legs.value = [];
    resetSmile(form.smile, kindOf(family));
    if (form.strategy.value === "custom") form.strategy.value = "straddle";
    onPick();
  }
  return (
    <div className="grid grid-cols-3 gap-1" role="group" aria-label="Option family">
      {FAMILY_IDS.map((id) => (
        <button
          key={id}
          type="button"
          data-testid={`family-${id}`}
          aria-pressed={form.family.value === id}
          onClick={() => pick(id)}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            form.family.value === id ? "bg-blue-700 text-white" : OFF_BUTTON
          }`}
        >
          {FAMILIES[id].label}
        </button>
      ))}
    </div>
  );
}

function StrategyPicker({ form }: { form: Form }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label">Strategy</span>
      <select
        className={INPUT}
        value={form.strategy.value}
        data-testid="strategy-select"
        onChange={(e) => {
          form.strategy.value = e.target.value as RateOptionStrategyId;
          if (form.strategy.value === "custom" && form.legs.value.length === 0) {
            form.legs.value = [newLeg("up", form.strike.value)];
          }
        }}
      >
        {STRATEGIES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label[form.family.value]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Inputs({ form, view }: { form: Form; view: FamilyView }) {
  const unit = volUnit(form.volType.value, form.family.value);
  const custom = form.strategy.value === "custom";
  return (
    <div className="grid grid-cols-3 gap-2">
      {view.expiry && (
        <Field label="Expiry (yrs)" value={form.expiry} step="0.25" testId="rs-expiry" />
      )}
      <Field label={view.tenorLabel} value={form.tenor} step="0.5" testId="rs-tenor" />
      {!custom && (
        <Field
          label={view.strikeLabel}
          value={form.strike}
          step={view.strikeStep}
          testId="rs-strike"
        />
      )}
      {!custom && (
        <Field label={view.widthLabel} value={form.width} step={view.widthStep} testId="rs-width" />
      )}
      <Field
        label={volLabel(unit.label, form.smile.on.value)}
        value={form.vol}
        step={unit.step}
        testId="rs-vol"
      />
      <Field label="Notional (m)" value={form.notionalM} step="1" testId="rs-notional" />
      {view.coupon && <Field label="Coupon %" value={form.coupon} step="0.25" testId="rs-coupon" />}
    </div>
  );
}

function LegEditorRow({
  leg,
  index,
  view,
  onChange,
  onRemove,
}: {
  leg: LegDraft;
  index: number;
  view: FamilyView;
  onChange: (leg: LegDraft) => void;
  onRemove: () => void;
}) {
  return (
    <div className={LEG_ROW} data-testid={`custom-leg-${index}`}>
      <select
        className={INPUT}
        value={leg.kind}
        aria-label={`Leg ${index + 1} option`}
        onChange={(e) => onChange({ ...leg, kind: e.target.value as StrategyLegKind })}
      >
        <option value="up">{view.kinds.up}</option>
        <option value="down">{view.kinds.down}</option>
      </select>
      <input
        type="number"
        className={INPUT}
        value={leg.strike}
        step="any"
        aria-label={`Leg ${index + 1} strike`}
        onChange={(e) => onChange({ ...leg, strike: e.target.value })}
      />
      <input
        type="number"
        className={INPUT}
        value={leg.quantity}
        step="1"
        aria-label={`Leg ${index + 1} quantity (negative = short)`}
        onChange={(e) => onChange({ ...leg, quantity: e.target.value })}
      />
      <button type="button" className={SMALL_BUTTON} onClick={onRemove} title="Remove leg">
        ✕
      </button>
    </div>
  );
}

function LegEditor({ form, view }: { form: Form; view: FamilyView }) {
  const legs = form.legs.value;
  const update = (index: number, leg: LegDraft) => {
    form.legs.value = legs.map((l, i) => (i === index ? leg : l));
  };
  const remove = (index: number) => {
    form.legs.value = legs.filter((_, i) => i !== index);
  };
  const add = () => {
    form.legs.value = [...legs, newLeg("up", form.strike.value)];
  };
  return (
    <div className="flex flex-col gap-1" data-testid="custom-legs">
      <div className={`${LEG_ROW} text-[10px] text-muted`}>
        <span>Option</span>
        <span>{view.strikeLabel.replace("Centre s", "S")}</span>
        <span>Qty (− short)</span>
        <span />
      </div>
      {legs.map((leg, i) => (
        <LegEditorRow
          key={leg.id}
          leg={leg}
          index={i}
          view={view}
          onChange={(l) => update(i, l)}
          onRemove={() => remove(i)}
        />
      ))}
      {legs.length < 8 && (
        <button type="button" className={SMALL_BUTTON} onClick={add} data-testid="add-leg">
          + Add leg
        </button>
      )}
    </div>
  );
}

function NetSummary({ r }: { r: RateOptionStrategyResponse }) {
  const view = FAMILIES[r.family];
  const debit = r.price >= 0;
  return (
    <div className="rounded bg-panel p-3">
      <div className="flex items-baseline justify-between">
        <span className="text-label">Net premium · {debit ? "debit" : "credit"}</span>
        <span className="text-lg font-bold text-primary tabular-nums font-mono">
          {r.premium.toFixed(2)}
          <span className="ml-1 text-xs text-label">{PREMIUM_UNIT[r.premiumUnit]}</span>
        </span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
        <div>
          <span className="text-muted">Net PV</span>
          <div className="font-mono text-default">{money(r.price)}</div>
        </div>
        <div>
          <span className="text-muted">Forward</span>
          <div className="font-mono text-default">{view.showStrike(r.forward)}</div>
        </div>
        <div>
          <span className="text-muted">Legs</span>
          <div className="font-mono text-default">{r.legs.length}</div>
        </div>
      </div>
    </div>
  );
}

function LegTable({ r }: { r: RateOptionStrategyResponse }) {
  const view = FAMILIES[r.family];
  const formatVol = volUnit(r.volType, r.family).format;
  return (
    <div className="rounded bg-panel">
      <table className="w-full text-[10px] tabular-nums" data-testid="strategy-legs">
        <thead className="text-muted">
          <tr>
            <th className="px-2 py-1 text-left font-normal">Position</th>
            <th className="px-2 py-1 text-left font-normal">Option</th>
            <th className="px-2 py-1 text-right font-normal">Vol</th>
            <th className="px-2 py-1 text-right font-normal">Premium</th>
            <th className="px-2 py-1 text-right font-normal">PV</th>
          </tr>
        </thead>
        <tbody className="font-mono text-default">
          {r.legs.map((leg) => (
            <tr
              key={`${leg.kind}:${leg.strike}:${leg.quantity}:${leg.vol}`}
              className="border-t border-divider/40"
            >
              <td
                className={`px-2 py-0.5 ${leg.quantity < 0 ? "text-red-400" : "text-emerald-400"}`}
              >
                {leg.quantity < 0 ? "Short" : "Long"} {Math.abs(leg.quantity)}
              </td>
              <td className="px-2 py-0.5">
                {view.kinds[leg.kind]} {view.showStrike(leg.strike)}
              </td>
              <td className="px-2 py-0.5 text-right">{formatVol(leg.vol)}</td>
              <td className="px-2 py-0.5 text-right">{leg.premium.toFixed(2)}</td>
              <td className="px-2 py-0.5 text-right">{money(leg.pv)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Units = { move: string; vega: string };

const GREEK_ROWS: { key: keyof RateOptionGreeks; label: (u: Units) => string }[] = [
  { key: "delta", label: (u) => `Δ Delta (per ${u.move} fwd)` },
  { key: "gamma", label: (u) => `Γ Gamma (per ${u.move}²)` },
  { key: "vega", label: (u) => `ν Vega (${u.vega})` },
  { key: "theta", label: () => "Θ Theta (per day)" },
  { key: "dv01", label: () => "DV01 (curve +1bp)" },
];

function NetGreeks({ greeks, units }: { greeks: RateOptionGreeks; units: Units }) {
  return (
    <div>
      <div className="text-[10px] text-muted uppercase tracking-wide mb-1">Net Greeks (PV)</div>
      <div className="rounded bg-panel px-3 py-1">
        {GREEK_ROWS.map(({ key, label }) => (
          <div
            key={key}
            className="flex justify-between items-center py-1 border-b border-panel last:border-0"
          >
            <span className="text-muted text-[11px]">{label(units)}</span>
            <span
              className={`text-[11px] tabular-nums font-mono ${
                greeks[key] < 0 ? "text-red-400" : "text-secondary"
              }`}
            >
              {money(greeks[key])}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const CHART = { width: 300, height: 110, pad: 4 };

/** The expiry P&L line, scaled into the chart box. */
function chartPath(points: PayoffPoint[]) {
  const xs = points.map((p) => p.forward);
  const ys = points.map((p) => p.pnl);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(0, ...ys), Math.max(0, ...ys)];
  const sx = (x: number) => CHART.pad + ((x - x0) / (x1 - x0 || 1)) * (CHART.width - 2 * CHART.pad);
  const sy = (y: number) =>
    CHART.height - CHART.pad - ((y - y0) / (y1 - y0 || 1)) * (CHART.height - 2 * CHART.pad);
  const line = points.map((p) => `${sx(p.forward).toFixed(1)},${sy(p.pnl).toFixed(1)}`).join(" ");
  return { line, sx, zeroY: sy(0) };
}

function PayoffChart({ r }: { r: RateOptionStrategyResponse }) {
  const view = FAMILIES[r.family];
  const { line, sx, zeroY } = chartPath(r.payoff);
  const first = r.payoff[0];
  const last = r.payoff.at(-1);
  return (
    <div>
      <div className="text-[10px] text-muted uppercase tracking-wide mb-1">P&amp;L at expiry</div>
      <div className="rounded bg-panel p-2">
        <svg
          viewBox={`0 0 ${CHART.width} ${CHART.height}`}
          className="h-28 w-full"
          preserveAspectRatio="none"
          role="img"
          aria-label="Profit and loss at expiry against the forward"
          data-testid="strategy-payoff"
        >
          <line
            x1="0"
            x2={CHART.width}
            y1={zeroY}
            y2={zeroY}
            className="stroke-divider"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={sx(r.forward)}
            x2={sx(r.forward)}
            y1="0"
            y2={CHART.height}
            className="stroke-blue-500"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
          {[...new Set(r.legs.map((leg) => leg.strike))].map((strike) => (
            <line
              key={strike}
              x1={sx(strike)}
              x2={sx(strike)}
              y1="0"
              y2={CHART.height}
              className="stroke-amber-500/40"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <polyline
            points={line}
            fill="none"
            className="stroke-emerald-400"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="flex justify-between text-[9px] text-muted font-mono">
          <span>{first ? view.showStrike(first.forward) : ""}</span>
          <span className="text-blue-400">fwd {view.showStrike(r.forward)}</span>
          <span>{last ? view.showStrike(last.forward) : ""}</span>
        </div>
      </div>
    </div>
  );
}

const bound = (n: number | null) => (n === null ? "Unlimited" : money(n));

function Profile({ r }: { r: RateOptionStrategyResponse }) {
  const view = FAMILIES[r.family];
  const breakevens = r.breakevens.map(view.showStrike).join(", ") || "None";
  return (
    <div className="grid grid-cols-3 gap-2 rounded bg-panel p-2 text-[10px]">
      <div>
        <span className="text-muted">Max profit</span>
        <div className="font-mono text-emerald-400" data-testid="strategy-max-profit">
          {bound(r.maxProfit)}
        </div>
      </div>
      <div>
        <span className="text-muted">Max loss</span>
        <div className="font-mono text-red-400" data-testid="strategy-max-loss">
          {bound(r.maxLoss)}
        </div>
      </div>
      <div>
        <span className="text-muted">Breakevens</span>
        <div className="font-mono text-default" data-testid="strategy-breakevens">
          {breakevens}
        </div>
      </div>
    </div>
  );
}

function StrategyResult({ r }: { r: RateOptionStrategyResponse }) {
  return (
    <div className="space-y-3" data-testid="rate-strategy-result">
      <div className="text-[11px] font-semibold text-secondary">{r.label}</div>
      <NetSummary r={r} />
      <LegTable r={r} />
      <NetGreeks
        greeks={r.greeks}
        units={{ move: FAMILIES[r.family].move, vega: VEGA_LABEL[r.vegaUnit] }}
      />
      <PayoffChart r={r} />
      {r.smileCurve && (
        <SmileChart
          points={r.smileCurve}
          strikes={r.legs.map((leg) => leg.strike)}
          formatStrike={FAMILIES[r.family].showStrike}
          formatVol={volUnit(r.volType, r.family).format}
        />
      )}
      <Profile r={r} />
      <div className="text-[9px] text-divider text-right">
        Computed {formatUtcTime(r.computedAt)} ·{" "}
        {r.volType === "normal" ? "Bachelier normal vol" : "Black-76"}
        {r.smileCurve ? " with a SABR smile" : ", one flat vol"}, forwards moved in parallel
      </div>
    </div>
  );
}

function Actions({
  loading,
  result,
  onCustomise,
}: {
  loading: boolean;
  result: RateOptionStrategyResponse | null;
  onCustomise: () => void;
}) {
  return (
    <div className="flex gap-2">
      <button
        type="submit"
        disabled={loading}
        data-testid="rate-strategy-price-btn"
        className="flex-1 rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
      >
        {loading ? "Computing…" : "Price Strategy"}
      </button>
      {result && result.strategy !== "custom" && (
        <button
          type="button"
          onClick={onCustomise}
          data-testid="rate-strategy-customise-btn"
          title="Copy these legs into custom legs to change strikes or sizes"
          className={SMALL_BUTTON}
        >
          Edit legs
        </button>
      )}
    </div>
  );
}

function useStrategyForm(): Form {
  return {
    family: useSignal<RateOptionFamily>("swaption"),
    strategy: useSignal<RateOptionStrategyId>("straddle"),
    expiry: useSignal("1"),
    tenor: useSignal(FAMILIES.swaption.defaults.tenor),
    strike: useSignal(FAMILIES.swaption.defaults.strike),
    width: useSignal(FAMILIES.swaption.defaults.width),
    vol: useSignal(FAMILIES.swaption.defaults.vol),
    notionalM: useSignal("10"),
    coupon: useSignal("4.50"),
    legs: useSignal<LegDraft[]>([]),
    smile: useSmileState(),
    volType: useSignal<RateOptionVolType>("lognormal"),
  };
}

function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="text-red-400 text-[10px]" role="alert">
      Error: {errorMessage(error)}
    </p>
  );
}

export function RateOptionStrategyBuilder() {
  const form = useStrategyForm();
  const result = useSignal<RateOptionStrategyResponse | null>(null);
  const [price, { isLoading, error }] = useGetRateOptionStrategyMutation();
  const view = FAMILIES[form.family.value];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      result.value = await price(requestFor(form)).unwrap();
    } catch {
      /* error shown below */
    }
  }

  function customise() {
    const r = result.value;
    if (!r) return;
    form.legs.value = r.legs.map((leg) => draftFor(leg, r.family));
    form.strategy.value = "custom";
  }

  return (
    <div className="flex flex-col gap-3" data-testid="rate-strategy-builder">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2" noValidate>
        <FamilyPicker
          form={form}
          onPick={() => {
            result.value = null;
          }}
        />
        <StrategyPicker form={form} />
        <Inputs form={form} view={view} />
        <VolTypePicker
          volType={form.volType.value}
          testId="rs"
          onPick={(volType) => {
            form.volType.value = volType;
            const family = form.family.value;
            form.vol.value = defaultVol(volType, kindOf(family), FAMILIES[family].defaults.vol);
            result.value = null;
          }}
        />
        <SmileControls state={form.smile} testId="rs" />
        {form.strategy.value === "custom" && <LegEditor form={form} view={view} />}
        <Actions loading={isLoading} result={result.value} onCustomise={customise} />
        <ErrorLine error={error} />
      </form>

      {result.value ? (
        <StrategyResult r={result.value} />
      ) : (
        <div className="flex flex-1 items-center justify-center text-divider text-[11px]">
          Choose a strategy and click Price Strategy
        </div>
      )}
    </div>
  );
}
