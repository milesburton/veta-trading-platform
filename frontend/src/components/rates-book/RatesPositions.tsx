import { errorText, money, signClass } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useGetRatesPositionsQuery } from "@veta/frontend/store/ratesBookApi.ts";
import type { RiskTotals } from "@veta/frontend/types/ratesBook.ts";
import { formatUtcDateTime } from "@veta/frontend/utils/clock.ts";

const RISK: { key: keyof RiskTotals; label: string }[] = [
  { key: "pv", label: "PV" },
  { key: "pnl", label: "P&L" },
  { key: "delta", label: "Delta /bp" },
  { key: "dv01", label: "DV01" },
  { key: "vega", label: "Vega /pt" },
  { key: "theta", label: "Theta /day" },
];

const REFRESH_MS = 30_000;

function RiskCells({ r }: { r: RiskTotals }) {
  return (
    <>
      {RISK.map(({ key }) => (
        <td key={key} className={`text-right font-mono ${key === "pnl" ? signClass(r.pnl) : ""}`}>
          {money(r[key])}
        </td>
      ))}
    </>
  );
}

function RiskHead({ first }: { first: string }) {
  return (
    <thead className="text-left text-label">
      <tr>
        <th>{first}</th>
        {RISK.map(({ key, label }) => (
          <th key={key} className="text-right">
            {label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export function RatesPositions() {
  const { data, error } = useGetRatesPositionsQuery(undefined, { pollingInterval: REFRESH_MS });
  if (error) return <p className="text-[10px] text-red-400">Error: {errorText(error)}</p>;
  if (!data) return <p className="text-[11px] text-muted">Loading positions…</p>;
  if (data.rows.length === 0) return <p className="text-[11px] text-muted">No live positions.</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="rates-positions">
      <table className="w-full text-[11px]">
        <RiskHead first="Book" />
        <tbody>
          {data.byBook.map((b) => (
            <tr key={b.book} className="border-t border-divider">
              <td className="py-1">
                {b.book} <span className="text-muted">({b.trades})</span>
              </td>
              <RiskCells r={b} />
            </tr>
          ))}
          <tr className="border-t border-divider font-semibold" data-testid="rates-totals">
            <td className="py-1">Total</td>
            <RiskCells r={data.totals} />
          </tr>
        </tbody>
      </table>
      <table className="w-full text-[11px]">
        <RiskHead first="Trade" />
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.tradeId} className="border-t border-divider">
              <td className="py-1" title={r.tradeId}>
                {r.description}
                {r.matured && <span className="text-muted"> (expired)</span>}
              </td>
              <RiskCells r={r} />
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-muted">
        Marked {formatUtcDateTime(data.markedAt)} on today&apos;s curve; refreshes every 30s.
      </p>
    </div>
  );
}
