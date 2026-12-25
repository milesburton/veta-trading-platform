import { errorText, money, premium } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  useCancelRatesTradeMutation,
  useListRatesTradesQuery,
} from "@veta/frontend/store/ratesBookApi.ts";
import type { RatesTrade } from "@veta/frontend/types/ratesBook.ts";
import { formatUtcDateTime } from "@veta/frontend/utils/clock.ts";

const STATE_CLASS: Record<RatesTrade["state"], string> = {
  LIVE: "text-emerald-400",
  MATURED: "text-muted",
  CANCELLED: "text-red-400 line-through",
  EXERCISED: "text-blue-300",
  EXPIRED: "text-muted",
};

function TradeRow({ t, onCancel }: { t: RatesTrade; onCancel: (id: string) => void }) {
  return (
    <tr className="border-t border-divider" data-testid={`rates-trade-${t.tradeId}`}>
      <td className="whitespace-nowrap py-1 pr-1 font-mono">{t.tradeId}</td>
      <td>{formatUtcDateTime(t.bookedAt)}</td>
      <td>
        {t.description}
        {t.hedgeFor && <span className="text-muted"> (hedge for {t.hedgeFor})</span>}
      </td>
      <td>{t.counterparty}</td>
      <td>{t.book}</td>
      <td className="text-right font-mono">{premium(t.premium, t.premiumUnit)}</td>
      <td className="text-right font-mono">{money(t.bookedPv)}</td>
      <td className={STATE_CLASS[t.state]}>{t.state}</td>
      <td>
        {t.state === "LIVE" && (
          <button
            type="button"
            className="text-[10px] text-muted hover:text-red-400"
            data-testid={`rates-cancel-${t.tradeId}`}
            onClick={() => onCancel(t.tradeId)}
          >
            Cancel
          </button>
        )}
      </td>
    </tr>
  );
}

export function RatesBlotter() {
  const { data: trades = [], error } = useListRatesTradesQuery();
  const [cancel] = useCancelRatesTradeMutation();
  if (error) return <p className="text-[10px] text-red-400">Error: {errorText(error)}</p>;
  if (trades.length === 0) {
    return <p className="text-[11px] text-muted">No rates trades booked yet.</p>;
  }
  return (
    <table className="w-full text-[11px]" data-testid="rates-blotter">
      <thead className="text-left text-label">
        <tr>
          <th>Trade</th>
          <th>Booked</th>
          <th>Description</th>
          <th>Cpty</th>
          <th>Book</th>
          <th className="text-right">Premium</th>
          <th className="text-right">Booked PV</th>
          <th>State</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {trades.map((t) => (
          <TradeRow key={t.tradeId} t={t} onCancel={(id) => void cancel(id)} />
        ))}
      </tbody>
    </table>
  );
}
