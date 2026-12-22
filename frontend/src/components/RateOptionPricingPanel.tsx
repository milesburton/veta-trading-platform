import { useSignal } from "@preact/signals-react";
import { useGetRateOptionMutation } from "@veta/frontend/store/analyticsApi.ts";
import type {
  RateOptionInstrument,
  RateOptionResponse,
  RateOptionSide,
} from "@veta/frontend/types/analytics.ts";
import { formatUtcTime } from "@veta/frontend/utils/clock.ts";

const INSTRUMENTS: { id: RateOptionInstrument; label: string }[] = [
  { id: "swaption", label: "Swaption" },
  { id: "cap", label: "Cap" },
  { id: "floor", label: "Floor" },
  { id: "bond-option", label: "Bond Opt" },
];

const SIDES: Partial<Record<RateOptionInstrument, RateOptionSide[]>> = {
  swaption: ["payer", "receiver"],
  "bond-option": ["call", "put"],
};

/** Sensible starting inputs for each instrument, as the user would type them. */
const DEFAULTS: Record<RateOptionInstrument, { strike: string; vol: string; tenor: string }> = {
  swaption: { strike: "4.00", vol: "20", tenor: "5" },
  cap: { strike: "4.00", vol: "25", tenor: "5" },
  floor: { strike: "3.50", vol: "25", tenor: "5" },
  "bond-option": { strike: "100.00", vol: "6", tenor: "10" },
};

const isRate = (i: RateOptionInstrument) => i !== "bond-option";
const hasExpiry = (i: RateOptionInstrument) => i === "swaption" || i === "bond-option";

const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const INPUT =
  "rounded border border-divider bg-panel px-2 py-1 text-xs focus:border-blue-500 focus:outline-none";

function Field({
  label,
  value,
  onChange,
  step,
  testId,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step: string;
  testId: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label">{label}</span>
      <input
        type="number"
        className={INPUT}
        value={value}
        step={step}
        min="0"
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function GreekRow({ label, value, title }: { label: string; value: number; title: string }) {
  return (
    <div
      className="flex justify-between items-center py-1 border-b border-panel last:border-0"
      title={title}
    >
      <span className="text-muted text-[11px]">{label}</span>
      <span
        className={`text-[11px] tabular-nums font-mono ${
          value < 0 ? "text-red-400" : "text-secondary"
        }`}
      >
        {money(value)}
      </span>
    </div>
  );
}

function Result({ r }: { r: RateOptionResponse }) {
  const rate = isRate(r.instrument);
  const forward = rate ? `${(r.forward * 100).toFixed(3)}%` : r.forward.toFixed(3);
  const move = rate ? "1bp" : "1.00";
  return (
    <div className="space-y-3" data-testid="rate-option-result">
      <div className="rounded bg-panel p-3">
        <div className="flex items-baseline justify-between">
          <span className="text-label">Premium</span>
          <span className="text-lg font-bold text-primary tabular-nums font-mono">
            {r.premium.toFixed(2)}
            <span className="ml-1 text-xs text-label">
              {r.premiumUnit === "bp" ? "bp" : "per 100"}
            </span>
          </span>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
          <div>
            <span className="text-muted">PV</span>
            <div className="font-mono text-default">{money(r.price)}</div>
          </div>
          <div>
            <span className="text-muted">
              {rate ? (r.instrument === "swaption" ? "Fwd swap" : "Cap ATM") : "Fwd price"}
            </span>
            <div className="font-mono text-default">{forward}</div>
          </div>
          <div>
            <span className="text-muted">{rate ? "Annuity" : "DF to expiry"}</span>
            <div className="font-mono text-default">{r.annuity.toFixed(4)}</div>
          </div>
        </div>
      </div>

      <div>
        <div className="text-[10px] text-muted uppercase tracking-wide mb-1">Greeks (PV)</div>
        <div className="rounded bg-panel px-3 py-1">
          <GreekRow
            label={`Δ Delta (per ${move} fwd)`}
            value={r.greeks.delta}
            title="PV change when the forward moves, curve shape otherwise unchanged"
          />
          <GreekRow
            label={`Γ Gamma (per ${move}²)`}
            value={r.greeks.gamma}
            title="Change in delta for a further move in the forward"
          />
          <GreekRow
            label="ν Vega (per vol pt)"
            value={r.greeks.vega}
            title="PV change for +1 point of Black volatility"
          />
          <GreekRow
            label="Θ Theta (per day)"
            value={r.greeks.theta}
            title="Time decay per calendar day, curve held fixed"
          />
          <GreekRow
            label="DV01 (curve +1bp)"
            value={r.greeks.dv01}
            title="PV change for a parallel +1bp shift of the whole yield curve"
          />
        </div>
      </div>

      {r.caplets && r.caplets.length > 0 && (
        <div>
          <div className="text-[10px] text-muted uppercase tracking-wide mb-1">
            {r.instrument === "cap" ? "Caplets" : "Floorlets"} ({r.caplets.length})
          </div>
          <div className="max-h-40 overflow-y-auto rounded bg-panel">
            <table className="w-full text-[10px] tabular-nums" data-testid="caplet-table">
              <thead className="sticky top-0 bg-panel text-muted">
                <tr>
                  <th className="px-2 py-1 text-left font-normal">Reset</th>
                  <th className="px-2 py-1 text-right font-normal">Fwd</th>
                  <th className="px-2 py-1 text-right font-normal">PV</th>
                </tr>
              </thead>
              <tbody className="font-mono text-default">
                {r.caplets.map((c) => (
                  <tr key={c.resetYears} className="border-t border-divider/40">
                    <td className="px-2 py-0.5">{c.resetYears.toFixed(2)}y</td>
                    <td className="px-2 py-0.5 text-right">{(c.forward * 100).toFixed(3)}%</td>
                    <td className="px-2 py-0.5 text-right">{money(c.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="text-[9px] text-divider text-right">
        Computed {formatUtcTime(r.computedAt)} · Black-76 lognormal vol
      </div>
    </div>
  );
}

export function RateOptionPricingPanel() {
  const instrument = useSignal<RateOptionInstrument>("swaption");
  const side = useSignal<RateOptionSide>("payer");
  const expiry = useSignal("1");
  const tenor = useSignal(DEFAULTS.swaption.tenor);
  const strike = useSignal(DEFAULTS.swaption.strike);
  const vol = useSignal(DEFAULTS.swaption.vol);
  const notionalM = useSignal("10");
  const coupon = useSignal("4.50");
  const result = useSignal<RateOptionResponse | null>(null);

  const [price, { isLoading, error }] = useGetRateOptionMutation();

  function choose(i: RateOptionInstrument) {
    instrument.value = i;
    side.value = SIDES[i]?.[0] ?? (i === "floor" ? "put" : "call");
    tenor.value = DEFAULTS[i].tenor;
    strike.value = DEFAULTS[i].strike;
    vol.value = DEFAULTS[i].vol;
    result.value = null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const i = instrument.value;
    try {
      result.value = await price({
        instrument: i,
        side: side.value,
        ...(hasExpiry(i) ? { expiryYears: Number(expiry.value) } : {}),
        tenorYears: Number(tenor.value),
        strike: isRate(i) ? Number(strike.value) / 100 : Number(strike.value),
        vol: Number(vol.value) / 100,
        notional: Number(notionalM.value) * 1_000_000,
        ...(i === "bond-option" ? { couponRate: Number(coupon.value) / 100 } : {}),
      }).unwrap();
    } catch {
      /* error shown below */
    }
  }

  function strikeAtForward() {
    const r = result.value;
    if (!r) return;
    strike.value = isRate(r.instrument) ? (r.forward * 100).toFixed(3) : r.forward.toFixed(3);
  }

  const i = instrument.value;
  const sides = SIDES[i];
  const message =
    error && "data" in error ? (error.data as { error?: string } | undefined)?.error : null;

  return (
    <div
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary"
      data-testid="rate-option-panel"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Rate Options · Black-76</span>
        <span className="rounded bg-blue-900/40 px-2 py-0.5 text-[10px] text-blue-300">
          vs Nelson-Siegel
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Instrument">
          {INSTRUMENTS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              data-testid={`instrument-${id}`}
              aria-pressed={i === id}
              onClick={() => choose(id)}
              className={`rounded py-1 text-[11px] font-semibold transition-colors ${
                i === id ? "bg-blue-700 text-white" : "bg-panel text-muted hover:text-default"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {sides && (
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
                  side.value === s
                    ? s === "payer" || s === "call"
                      ? "bg-emerald-800 text-emerald-200"
                      : "bg-red-900 text-red-200"
                    : "bg-panel text-muted hover:text-default"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          {hasExpiry(i) && (
            <Field
              label="Expiry (yrs)"
              value={expiry.value}
              step="0.25"
              testId="ro-expiry"
              onChange={(v) => {
                expiry.value = v;
              }}
            />
          )}
          <Field
            label={
              i === "swaption"
                ? "Swap tenor (yrs)"
                : i === "bond-option"
                  ? "Bond life (yrs)"
                  : "Length (yrs)"
            }
            value={tenor.value}
            step="0.5"
            testId="ro-tenor"
            onChange={(v) => {
              tenor.value = v;
            }}
          />
          <Field
            label={isRate(i) ? "Strike %" : "Strike (per 100)"}
            value={strike.value}
            step={isRate(i) ? "0.05" : "0.25"}
            testId="ro-strike"
            onChange={(v) => {
              strike.value = v;
            }}
          />
          <Field
            label="Vol %"
            value={vol.value}
            step="0.5"
            testId="ro-vol"
            onChange={(v) => {
              vol.value = v;
            }}
          />
          <Field
            label="Notional (m)"
            value={notionalM.value}
            step="1"
            testId="ro-notional"
            onChange={(v) => {
              notionalM.value = v;
            }}
          />
          {i === "bond-option" && (
            <Field
              label="Coupon %"
              value={coupon.value}
              step="0.25"
              testId="ro-coupon"
              onChange={(v) => {
                coupon.value = v;
              }}
            />
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isLoading}
            data-testid="rate-option-price-btn"
            className="flex-1 rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {isLoading ? "Computing…" : "Price Option"}
          </button>
          {result.value && (
            <button
              type="button"
              onClick={strikeAtForward}
              data-testid="rate-option-atm-btn"
              title="Set the strike to the forward, then price again"
              className="rounded bg-panel px-2 text-[11px] text-muted hover:text-default"
            >
              Strike = ATM
            </button>
          )}
        </div>

        {error && (
          <p className="text-red-400 text-[10px]" role="alert">
            Error: {message ?? "Failed to compute, check analytics service."}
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
