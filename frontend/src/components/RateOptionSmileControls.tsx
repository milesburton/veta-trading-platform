import { type Signal, useSignal } from "@preact/signals-react";
import type {
  RateOptionResponse,
  RateOptionSmile,
  RateOptionVolType,
  SmilePoint,
} from "@veta/frontend/types/analytics.ts";

/** SABR inputs as typed. Off means a flat vol. */
export interface SmileState {
  on: Signal<boolean>;
  beta: Signal<string>;
  rho: Signal<string>;
  nu: Signal<string>;
}

/** Typical shapes: rates skew down (negative rho); bond prices move the other way. */
const DEFAULTS = {
  rates: { beta: "0.5", rho: "-0.25", nu: "0.45" },
  bond: { beta: "1", rho: "0.25", nu: "0.3" },
};

export type SmileKind = keyof typeof DEFAULTS;

export function useSmileState(): SmileState {
  return {
    on: useSignal(false),
    beta: useSignal(DEFAULTS.rates.beta),
    rho: useSignal(DEFAULTS.rates.rho),
    nu: useSignal(DEFAULTS.rates.nu),
  };
}

/** Put the defaults for rates or bond options back, keeping whether the smile is on. */
export function resetSmile(state: SmileState, kind: SmileKind) {
  const d = DEFAULTS[kind];
  state.beta.value = d.beta;
  state.rho.value = d.rho;
  state.nu.value = d.nu;
}

/** The request's smile, or nothing for a flat vol. */
export function smileRequest(state: SmileState): { smile?: RateOptionSmile } {
  if (!state.on.value) return {};
  return {
    smile: {
      beta: Number(state.beta.value),
      rho: Number(state.rho.value),
      nu: Number(state.nu.value),
    },
  };
}

const INPUT =
  "rounded border border-divider bg-panel px-2 py-1 text-xs focus:border-blue-500 focus:outline-none";

const PARAMS: { key: "beta" | "rho" | "nu"; label: string; step: string; title: string }[] = [
  { key: "beta", label: "β beta", step: "0.1", title: "0 is close to normal, 1 is lognormal" },
  {
    key: "rho",
    label: "ρ rho (skew)",
    step: "0.05",
    title: "Correlation of the forward and its vol",
  },
  { key: "nu", label: "ν nu (vol of vol)", step: "0.05", title: "Curvature of the smile" },
];

export function SmileControls({ state, testId }: { state: SmileState; testId: string }) {
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={state.on.value}
          data-testid={`${testId}-smile-toggle`}
          onChange={(e) => {
            state.on.value = e.target.checked;
          }}
        />
        SABR smile (vol becomes the ATM vol)
      </label>
      {state.on.value && (
        <div className="grid grid-cols-3 gap-2">
          {PARAMS.map(({ key, label, step, title }) => (
            <label key={key} className="flex flex-col gap-1" title={title}>
              <span className="text-label">{label}</span>
              <input
                type="number"
                className={INPUT}
                value={state[key].value}
                step={step}
                data-testid={`${testId}-smile-${key}`}
                onChange={(e) => {
                  state[key].value = e.target.value;
                }}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

const BOX = { width: 300, height: 90, pad: 4 };

function scale(points: SmilePoint[]) {
  const ks = points.map((p) => p.strike);
  const vs = points.map((p) => p.vol);
  const [k0, k1] = [Math.min(...ks), Math.max(...ks)];
  const [v0, v1] = [Math.min(...vs), Math.max(...vs)];
  const sx = (k: number) => BOX.pad + ((k - k0) / (k1 - k0 || 1)) * (BOX.width - 2 * BOX.pad);
  const sy = (v: number) =>
    BOX.height - BOX.pad - ((v - v0) / (v1 - v0 || 1)) * (BOX.height - 2 * BOX.pad);
  return { sx, sy, v0, v1, k0, k1 };
}

/** Vol against strike, with the priced strikes marked. */
export function SmileChart({
  points,
  strikes,
  formatStrike,
  formatVol,
}: {
  points: SmilePoint[];
  strikes: number[];
  formatStrike: (strike: number) => string;
  formatVol: (vol: number) => string;
}) {
  const { sx, sy, v0, v1, k0, k1 } = scale(points);
  const line = points.map((p) => `${sx(p.strike).toFixed(1)},${sy(p.vol).toFixed(1)}`).join(" ");
  return (
    <div>
      <div className="text-[10px] text-muted uppercase tracking-wide mb-1">
        Vol smile (SABR) · {formatVol(v0)} to {formatVol(v1)}
      </div>
      <div className="rounded bg-panel p-2">
        <svg
          viewBox={`0 0 ${BOX.width} ${BOX.height}`}
          className="h-20 w-full"
          preserveAspectRatio="none"
          role="img"
          aria-label="Black vol against strike"
          data-testid="smile-chart"
        >
          {[...new Set(strikes)].map((k) => (
            <line
              key={k}
              x1={sx(k)}
              x2={sx(k)}
              y1="0"
              y2={BOX.height}
              className="stroke-amber-500/40"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <polyline
            points={line}
            fill="none"
            className="stroke-violet-400"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="flex justify-between text-[9px] text-muted font-mono">
          <span>{formatStrike(k0)}</span>
          <span>strike</span>
          <span>{formatStrike(k1)}</span>
        </div>
      </div>
    </div>
  );
}

interface VolUnit {
  label: string;
  step: string;
  toApi: (typed: number) => number;
  format: (vol: number) => string;
}

const PERCENT: VolUnit = {
  label: "Vol %",
  step: "0.5",
  toApi: (typed) => typed / 100,
  format: (vol) => `${(vol * 100).toFixed(2)}%`,
};

/** How each vol convention is typed and shown: Black in %, normal in bp (rates) or points (bonds). */
export const VOL_UNITS: Record<RateOptionVolType, Record<SmileKind, VolUnit>> = {
  lognormal: { rates: PERCENT, bond: PERCENT },
  normal: {
    rates: {
      label: "Normal vol (bp)",
      step: "1",
      toApi: (typed) => typed / 10_000,
      format: (vol) => `${(vol * 10_000).toFixed(1)}bp`,
    },
    bond: {
      label: "Normal vol (points)",
      step: "0.1",
      toApi: (typed) => typed,
      format: (vol) => `${vol.toFixed(2)} pts`,
    },
  },
};

/** The vol field's label: "Vol %", or "ATM vol %" once a smile makes it the at-the-money vol. */
export const volLabel = (label: string, atm: boolean): string =>
  atm ? `ATM ${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;

/** Typical normal vols: about 85bp for a 1y5y swaption, 6 points on a 10-year bond. */
const NORMAL_DEFAULT: Record<SmileKind, string> = { rates: "85", bond: "6" };

/** The vol to start from when the convention or instrument changes. */
export function defaultVol(volType: RateOptionVolType, kind: SmileKind, black: string): string {
  return volType === "normal" ? NORMAL_DEFAULT[kind] : black;
}

export const VEGA_LABEL: Record<RateOptionResponse["vegaUnit"], string> = {
  "vol-point": "per vol pt",
  bp: "per 1bp vol",
  "tenth-point": "per 0.1pt vol",
};

const VOL_TYPES: { id: RateOptionVolType; label: string }[] = [
  { id: "lognormal", label: "Black (lognormal)" },
  { id: "normal", label: "Normal (Bachelier)" },
];

export function VolTypePicker({
  volType,
  onPick,
  testId,
}: {
  volType: RateOptionVolType;
  onPick: (volType: RateOptionVolType) => void;
  testId: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-1" role="group" aria-label="Vol convention">
      {VOL_TYPES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          data-testid={`${testId}-voltype-${id}`}
          aria-pressed={volType === id}
          onClick={() => onPick(id)}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            volType === id
              ? "bg-violet-900 text-violet-100"
              : "bg-panel text-muted hover:text-default"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
