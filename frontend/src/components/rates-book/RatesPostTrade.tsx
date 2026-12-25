import { type Signal, useSignal } from "@preact/signals-react";
import { errorText, INPUT, money } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useAffirmRatesConfirmationMutation,
  useGetRatesConfirmationQuery,
  useListRatesTradesQuery,
  useRunRatesLifecycleMutation,
} from "@veta/frontend/store/ratesBookApi.ts";
import type { LifecycleSummary, RatesTrade, Settlement } from "@veta/frontend/types/ratesBook.ts";
import { formatUtcDateTime } from "@veta/frontend/utils/clock.ts";

const AFFIRM_ROLES = new Set(["trader", "sales", "admin"]);

const CLEARING_CLASS: Record<string, string> = {
  pending: "text-amber-400",
  cleared: "text-emerald-400",
  rejected: "text-red-400",
  terminated: "text-muted",
};

const clearingText = (t: RatesTrade): string => t.clearing?.status ?? "bilateral";

const pendingPayments = (t: RatesTrade): Settlement[] =>
  (t.settlements ?? []).filter((s) => s.status === "pending");

function settlementText(t: RatesTrade): string {
  const next = pendingPayments(t)[0];
  if (next) return `${next.currency} ${money(next.amount)} on ${next.payDate}`;
  return (t.settlements ?? []).length > 0 ? "settled" : "none";
}

/** Counts that say what needs attention across the book. */
function PostTradeSummary({ trades }: { trades: RatesTrade[] }) {
  const toAffirm = trades.filter((t) => t.confirmation?.status === "issued").length;
  const clearing = trades.filter((t) => t.clearing?.status === "pending").length;
  const margin = trades
    .filter((t) => t.clearing?.status === "cleared")
    .reduce((sum, t) => sum + (t.clearing?.initialMargin ?? 0), 0);
  const payments = trades.reduce((n, t) => n + pendingPayments(t).length, 0);
  const tiles = [
    ["To affirm", String(toAffirm)],
    ["Pending clearing", String(clearing)],
    ["Initial margin at CCP", money(margin)],
    ["Payments due", String(payments)],
  ];
  return (
    <div className="grid grid-cols-4 gap-2" data-testid="rates-post-trade-summary">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded border border-divider px-2 py-1">
          <div className="text-[10px] text-label">{label}</div>
          <div className="font-mono text-sm">{value}</div>
        </div>
      ))}
    </div>
  );
}

const summaryText = (s: LifecycleSummary): string => {
  const parts = (
    [
      ["exercised", s.exercised],
      ["expired", s.expired],
      ["matured", s.matured],
      ["settled", s.settled],
      ["booked", s.booked],
    ] as const
  )
    .filter(([, ids]) => ids.length > 0)
    .map(([label, ids]) => `${label} ${ids.join(", ")}`);
  return parts.length > 0 ? parts.join(" · ") : "nothing was due";
};

/** Admin only: runs exercise, expiry, maturity and settlement as of the end of a day. */
function LifecycleRunner() {
  const asOf = useSignal("");
  const result = useSignal<string | null>(null);
  const [run, { isLoading, error }] = useRunRatesLifecycleMutation();
  const go = async () => {
    const summary = await run(asOf.value ? { asOf: asOf.value } : {}).unwrap();
    result.value = summaryText(summary);
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="rates-lifecycle">
      <span className="text-label">Run lifecycle as of</span>
      <input
        type="date"
        className={INPUT}
        data-testid="rates-lifecycle-date"
        value={asOf.value}
        onChange={(e) => {
          asOf.value = e.target.value;
        }}
      />
      <button
        type="button"
        className="rounded bg-blue-900 px-2 py-1 text-[11px] font-semibold text-blue-100 disabled:opacity-50"
        data-testid="rates-lifecycle-run"
        disabled={isLoading}
        onClick={() => void go().catch(() => {})}
      >
        Run
      </button>
      {result.value && (
        <span className="text-[11px] text-muted" data-testid="rates-lifecycle-result">
          {result.value}
        </span>
      )}
      {error && <span className="text-[10px] text-red-400">{errorText(error)}</span>}
    </div>
  );
}

function PostTradeRow({ t, selected }: { t: RatesTrade; selected: Signal<string | null> }) {
  const active = selected.value === t.tradeId;
  return (
    <tr
      className={`cursor-pointer border-t border-divider ${active ? "bg-blue-900/30" : ""}`}
      data-testid={`rates-pt-${t.tradeId}`}
      onClick={() => {
        selected.value = t.tradeId;
      }}
    >
      <td className="whitespace-nowrap py-1 pr-2 font-mono">{t.tradeId}</td>
      <td className="pr-2">{t.description}</td>
      <td
        className={`pr-2 ${t.confirmation?.status === "issued" ? "text-amber-400" : "text-emerald-400"}`}
      >
        {t.confirmation?.status ?? "n/a"}
      </td>
      <td className={`pr-2 ${CLEARING_CLASS[clearingText(t)] ?? "text-muted"}`}>
        {clearingText(t)}
      </td>
      <td className="whitespace-nowrap pr-2 font-mono">{settlementText(t)}</td>
      <td>{t.state}</td>
    </tr>
  );
}

function AffirmButton({ tradeId }: { tradeId: string }) {
  const role = useAppSelector((s) => s.auth.user?.role ?? "");
  const [affirm, { isLoading }] = useAffirmRatesConfirmationMutation();
  if (!AFFIRM_ROLES.has(role)) return null;
  return (
    <button
      type="button"
      className="rounded bg-emerald-800 px-2 py-1 text-[11px] font-semibold text-emerald-100 disabled:opacity-50"
      data-testid="rates-affirm"
      disabled={isLoading}
      onClick={() => void affirm(tradeId)}
    >
      Affirm
    </button>
  );
}

function EventLog({ t }: { t: RatesTrade }) {
  return (
    <ol className="space-y-0.5 text-[11px]" data-testid="rates-events">
      {(t.events ?? []).map((e) => (
        <li key={`${e.at}-${e.type}-${e.detail}`}>
          <span className="font-mono text-muted">{formatUtcDateTime(e.at)}</span>{" "}
          <span className="text-label">{e.type}</span> {e.detail}
        </li>
      ))}
    </ol>
  );
}

/** The selected trade: its confirmation (term sheet), affirmation and event log. */
function TradeDetail({ t }: { t: RatesTrade }) {
  const { data, error } = useGetRatesConfirmationQuery(t.tradeId);
  return (
    <div className="space-y-2 rounded border border-divider p-2" data-testid="rates-pt-detail">
      <div className="flex items-center justify-between">
        <span className="font-semibold">Confirmation {t.tradeId}</span>
        {t.confirmation?.status === "issued" && <AffirmButton tradeId={t.tradeId} />}
      </div>
      {error && <p className="text-[10px] text-red-400">{errorText(error)}</p>}
      {data && (
        <pre
          className="overflow-x-auto whitespace-pre font-mono text-[10px] leading-4"
          data-testid="rates-confirmation-text"
        >
          {data.text}
        </pre>
      )}
      <EventLog t={t} />
    </div>
  );
}

export function RatesPostTrade() {
  const { data: trades = [], error } = useListRatesTradesQuery();
  const selected = useSignal<string | null>(null);
  const role = useAppSelector((s) => s.auth.user?.role ?? "");
  const current = trades.find((t) => t.tradeId === selected.value);
  if (error) return <p className="text-[10px] text-red-400">Error: {errorText(error)}</p>;
  return (
    <div className="space-y-3" data-testid="rates-post-trade">
      <PostTradeSummary trades={trades} />
      {role === "admin" && <LifecycleRunner />}
      {trades.length === 0 ? (
        <p className="text-[11px] text-muted">No rates trades booked yet.</p>
      ) : (
        <table className="w-full text-[11px]">
          <thead className="text-left text-label [&_th]:pr-2">
            <tr>
              <th>Trade</th>
              <th>Description</th>
              <th>Confirmation</th>
              <th>Clearing</th>
              <th>Next payment</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t) => (
              <PostTradeRow key={t.tradeId} t={t} selected={selected} />
            ))}
          </tbody>
        </table>
      )}
      {current && <TradeDetail t={current} />}
    </div>
  );
}
