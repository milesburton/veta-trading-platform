import { PLUGIN_ALGO_CATALOGUE, type ParamSpec } from "@shared/algoCatalogue";
import type { PluginStrategy } from "@shared/primitives";
import { pluginInputKey, type PluginInputs, pluginRawValues } from "./buildAlgoParams";

interface Props {
  strategy: PluginStrategy;
  inputs: PluginInputs;
  errors: readonly string[];
  onChange: (key: string, value: string) => void;
}

const FIELD_CLASS =
  "w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500 tabular-nums";

/** Order-ticket fields for a plugin strategy, built from its catalogue entry (ADR 0019). */
export function PluginStrategyParams({ strategy, inputs, errors, onChange }: Props) {
  const spec = PLUGIN_ALGO_CATALOGUE[strategy];
  const values = pluginRawValues(strategy, inputs);
  return (
    <div data-testid="strategy-params" className="border border-panel rounded p-2 space-y-2">
      <div className="text-[10px] text-subtle uppercase tracking-wider">{spec.title} Params</div>
      <p className="text-[11px] text-muted">{spec.summary}</p>
      <div className="grid grid-cols-2 gap-2">
        {spec.params.map((param) => (
          <ParamField
            key={param.key}
            id={`plugin-${strategy}-${param.key}`}
            param={param}
            value={values[param.key] ?? ""}
            onChange={(v) => onChange(pluginInputKey(strategy, param.key), v)}
          />
        ))}
      </div>
      {errors.length > 0 && (
        <ul className="text-xs text-warning" role="alert" data-testid="plugin-param-errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ParamField({
  id,
  param,
  value,
  onChange,
}: {
  id: string;
  param: ParamSpec;
  value: string;
  onChange: (value: string) => void;
}) {
  const label =
    param.kind === "number" && param.unit ? `${param.label} (${param.unit})` : param.label;
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-muted mb-1" title={param.help}>
        {label}
      </label>
      {param.kind === "choice" ? (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-testid={`param-${param.key}`}
          className={FIELD_CLASS}
        >
          {param.choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type="number"
          min={param.min}
          max={param.max}
          step={param.step ?? 1}
          placeholder={param.optional ? "optional" : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-testid={`param-${param.key}`}
          className={FIELD_CLASS}
        />
      )}
    </div>
  );
}
