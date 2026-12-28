import { type Signal, useSignal } from "@preact/signals-react";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  BUTTON,
  level,
  secondsLeft,
  STATE_CLASS,
  STATUS_CLASS,
  STATUS_LABELS,
} from "@veta/frontend/components/rates-rfq/rfqFormat.ts";
import { RfqThread } from "@veta/frontend/components/rates-rfq/RfqThread.tsx";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useActOnRatesRfqMutation,
  useListRatesRfqsQuery,
} from "@veta/frontend/store/ratesRfqApi.ts";
import type { TradeSide } from "@veta/frontend/types/ratesBook.ts";
import type { DealerQuote, RatesRfq, RfqActionRequest } from "@veta/frontend/types/ratesRfq.ts";

type Act = (req: Omit<RfqActionRequest, "rfqId">) => void;

/** Client RFQs that name the VETA desk carry a chat with the desk. */
const hasDeskThread = (rfq: RatesRfq): boolean =>
  rfq.requesterRole === "external-client" && rfq.quotes.some((q) => q.dealerId === "VETA");
const isLive = (rfq: RatesRfq): boolean => rfq.state === "QUOTING";
const canTrade = (rfq: RatesRfq, side: TradeSide): boolean => !rfq.side || rfq.side === side;
const quoted = (q: DealerQuote): boolean => q.status === "QUOTED";

/** Best bid (highest) and offer (lowest) among live quotes. */
function best(rfq: RatesRfq): { bid?: number; offer?: number } {
  const live = rfq.quotes.filter(quoted);
  if (live.length === 0) return {};
  return {
    bid: Math.max(...live.map((q) => Number(q.bid))),
    offer: Math.min(...live.map((q) => Number(q.offer))),
  };
}

function RfqList({ rfqs, selected }: { rfqs: RatesRfq[]; selected: Signal<string | null> }) {
  const now = Date.now();
  return (
    <ul className="flex max-h-32 flex-col overflow-y-auto" data-testid="rfq-list">
      {rfqs.map((r) => (
        <li key={r.rfqId}>
          <button
            type="button"
            onClick={() => {
              selected.value = r.rfqId;
            }}
            aria-pressed={selected.value === r.rfqId}
            className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-panel aria-pressed:bg-panel"
          >
            <span className="font-mono text-[10px] text-muted">{r.rfqId}</span>
            <span className="flex-1 truncate">{r.description}</span>
            <span className={`rounded px-1 text-[10px] ${STATE_CLASS[r.state]}`}>
              {isLive(r) ? `${secondsLeft(r, now)}s` : r.state}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TradeButtons({ rfq, q, act }: { rfq: RatesRfq; q: DealerQuote; act: Act }) {
  const live = isLive(rfq) && quoted(q);
  const trade = (side: TradeSide) =>
    act({ action: "execute", body: { dealerId: q.dealerId, side } });
  return (
    <span className="flex justify-end gap-1">
      {canTrade(rfq, "sell") && (
        <button
          type="button"
          disabled={!live}
          onClick={() => trade("sell")}
          data-testid={`rfq-hit-${q.dealerId}`}
          className={`${BUTTON} bg-red-700 text-white hover:brightness-90`}
        >
          Hit
        </button>
      )}
      {canTrade(rfq, "buy") && (
        <button
          type="button"
          disabled={!live}
          onClick={() => trade("buy")}
          data-testid={`rfq-lift-${q.dealerId}`}
          className={`${BUTTON} bg-emerald-700 text-white hover:brightness-90`}
        >
          Lift
        </button>
      )}
    </span>
  );
}

const bestClass = (n: number | undefined, top: number | undefined): string =>
  n !== undefined && n === top ? "font-bold text-primary" : "text-secondary";

function QuoteRow({
  rfq,
  q,
  act,
  top,
}: {
  rfq: RatesRfq;
  q: DealerQuote;
  act: Act;
  top: ReturnType<typeof best>;
}) {
  return (
    <tr className="border-t border-divider" data-testid={`rfq-quote-${q.dealerId}`}>
      <td className="py-1">{q.dealerName}</td>
      <td className={STATUS_CLASS[q.status]} title={q.note}>
        {STATUS_LABELS[q.status]}
      </td>
      <td className={`text-right font-mono ${bestClass(q.bid, top.bid)}`}>
        {level(q.bid, rfq.basis)}
      </td>
      <td className={`text-right font-mono ${bestClass(q.offer, top.offer)}`}>
        {level(q.offer, rfq.basis)}
      </td>
      <td>
        <TradeButtons rfq={rfq} q={q} act={act} />
      </td>
    </tr>
  );
}

function QuotesTable({ rfq, act }: { rfq: RatesRfq; act: Act }) {
  const top = best(rfq);
  return (
    <table className="w-full text-[11px]" data-testid="rfq-quotes">
      <thead className="text-label">
        <tr>
          <th className="text-left font-normal">Dealer</th>
          <th className="text-left font-normal">Status</th>
          <th className="text-right font-normal">Bid</th>
          <th className="text-right font-normal">Offer</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {rfq.quotes.map((q) => (
          <QuoteRow key={q.dealerId} rfq={rfq} q={q} act={act} top={top} />
        ))}
      </tbody>
    </table>
  );
}

function CounterForm({ rfq, act }: { rfq: RatesRfq; act: Act }) {
  const dealer = useSignal("");
  const side = useSignal<TradeSide>(rfq.side ?? "buy");
  const at = useSignal("");
  const targets = rfq.quotes.filter(quoted);
  const dealerId = dealer.value || targets[0]?.dealerId || "";
  if (!isLive(rfq) || targets.length === 0) return null;
  return (
    <div className="flex items-center gap-1" data-testid="rfq-counter">
      <select
        className={INPUT}
        value={dealerId}
        onChange={(e) => (dealer.value = e.target.value)}
        aria-label="Counter dealer"
      >
        {targets.map((q) => (
          <option key={q.dealerId} value={q.dealerId}>
            {q.dealerName}
          </option>
        ))}
      </select>
      <select
        className={INPUT}
        value={side.value}
        disabled={Boolean(rfq.side)}
        onChange={(e) => (side.value = e.target.value as TradeSide)}
        aria-label="Counter side"
      >
        <option value="buy">Buy at</option>
        <option value="sell">Sell at</option>
      </select>
      <input
        type="number"
        className={`${INPUT} w-20`}
        value={at.value}
        placeholder={rfq.unit}
        data-testid="rfq-counter-level"
        onChange={(e) => (at.value = e.target.value)}
      />
      <button
        type="button"
        className={`${BUTTON} bg-amber-700 text-white hover:brightness-90`}
        disabled={at.value === ""}
        data-testid="rfq-counter-btn"
        onClick={() =>
          act({ action: "counter", body: { dealerId, side: side.value, level: Number(at.value) } })
        }
      >
        Counter
      </button>
      <button
        type="button"
        className={`${BUTTON} ml-auto bg-panel text-muted hover:text-default`}
        data-testid="rfq-pass-btn"
        onClick={() => act({ action: "pass" })}
      >
        Pass
      </button>
    </div>
  );
}

function FillSummary({ rfq }: { rfq: RatesRfq }) {
  if (!rfq.fill) return null;
  const { fill } = rfq;
  const verb = fill.side === "buy" ? "Bought from" : "Sold to";
  return (
    <div
      className="rounded border border-emerald-800 bg-emerald-950/40 p-2 text-[11px]"
      data-testid="rfq-fill"
    >
      <div className="font-semibold text-emerald-300">
        {verb} {fill.dealerName} at {level(fill.level, rfq.basis)} {rfq.unit}
      </div>
      <div className="text-muted">
        Cover {level(rfq.cover, rfq.basis)} · booked{" "}
        {(fill.tradeIds ?? []).join(" + ") || "nothing"}
      </div>
    </div>
  );
}

function EventLog({ rfq }: { rfq: RatesRfq }) {
  return (
    <ol
      className="flex max-h-24 flex-col overflow-y-auto font-mono text-[10px] text-muted"
      data-testid="rfq-events"
    >
      {[...rfq.events].reverse().map((e) => (
        <li key={`${e.at}-${e.kind}-${e.dealerId ?? ""}-${e.detail}`}>
          {new Date(e.at).toISOString().slice(11, 19)} {e.kind} {e.detail}
        </li>
      ))}
    </ol>
  );
}

function RfqDetail({ rfq }: { rfq: RatesRfq }) {
  const [actOn, state] = useActOnRatesRfqMutation();
  const act: Act = (req) => {
    void actOn({ rfqId: rfq.rfqId, ...req });
  };
  return (
    <div className="flex flex-col gap-2 rounded border border-divider p-2" data-testid="rfq-detail">
      <div className="flex items-center gap-2">
        <span className="flex-1 font-semibold text-secondary">{rfq.description}</span>
        <span
          className={`rounded px-1.5 text-[10px] ${STATE_CLASS[rfq.state]}`}
          data-testid="rfq-state"
        >
          {isLive(rfq) ? `${secondsLeft(rfq, Date.now())}s left` : rfq.state}
        </span>
      </div>
      <div className="text-[10px] text-muted">
        {rfq.rfqId} · quoted in {rfq.unit} · mid {level(rfq.mid, rfq.basis)}
      </div>
      <QuotesTable rfq={rfq} act={act} />
      <CounterForm rfq={rfq} act={act} />
      {state.error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </p>
      )}
      <FillSummary rfq={rfq} />
      <EventLog rfq={rfq} />
      {hasDeskThread(rfq) && <RfqThread rfqId={rfq.rfqId} />}
    </div>
  );
}

/** The requester's RFQs, polled every second while open. */
export function RfqMonitor({ selected }: { selected: Signal<string | null> }) {
  const userId = useAppSelector((s) => s.auth.user?.id);
  const { data = [] } = useListRatesRfqsQuery(undefined, { pollingInterval: 1_000 });
  const mine = data.filter((r) => r.requesterId === userId);
  const rfq = mine.find((r) => r.rfqId === selected.value) ?? mine[0];
  if (!rfq) {
    return (
      <p className="text-muted" data-testid="rfq-none">
        No RFQs yet. Send one from Request.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <RfqDetail rfq={rfq} />
      <RfqList rfqs={mine} selected={selected} />
    </div>
  );
}
