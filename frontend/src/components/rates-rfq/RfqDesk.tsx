import { useSignal } from "@preact/signals-react";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  BUTTON,
  level,
  secondsLeft,
  sideLabel,
  STATE_CLASS,
  STATUS_CLASS,
  STATUS_LABELS,
} from "@veta/frontend/components/rates-rfq/rfqFormat.ts";
import { RfqThread } from "@veta/frontend/components/rates-rfq/RfqThread.tsx";
import {
  useActOnRatesRfqMutation,
  useListRatesRfqsQuery,
} from "@veta/frontend/store/ratesRfqApi.ts";
import type { DealerQuote, RatesRfq, RfqActionRequest } from "@veta/frontend/types/ratesRfq.ts";

const DESK_ID = "VETA";

type Act = (req: Omit<RfqActionRequest, "rfqId">) => void;

const deskQuote = (rfq: RatesRfq): DealerQuote | undefined =>
  rfq.quotes.find((q) => q.dealerId === DESK_ID);

const isOpen = (rfq: RatesRfq, q: DealerQuote): boolean =>
  rfq.state === "QUOTING" && q.status !== "DECLINED";

/** Bid and offer inputs, seeded a standard width around the reference mid. */
function QuoteForm({ rfq, q, act }: { rfq: RatesRfq; q: DealerQuote; act: Act }) {
  const bid = useSignal(level(q.bid ?? rfq.mid - rfq.width / 2, rfq.basis));
  const offer = useSignal(level(q.offer ?? rfq.mid + rfq.width / 2, rfq.basis));
  const hedge = useSignal(true);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <input
        type="number"
        className={`${INPUT} w-24`}
        value={bid.value}
        aria-label="Bid"
        data-testid={`desk-bid-${rfq.rfqId}`}
        onChange={(e) => {
          bid.value = e.target.value;
        }}
      />
      <input
        type="number"
        className={`${INPUT} w-24`}
        value={offer.value}
        aria-label="Offer"
        data-testid={`desk-offer-${rfq.rfqId}`}
        onChange={(e) => {
          offer.value = e.target.value;
        }}
      />
      <label className="flex items-center gap-1 text-[10px] text-muted">
        <input
          type="checkbox"
          checked={hedge.value}
          onChange={(e) => {
            hedge.value = e.target.checked;
          }}
        />
        Hedge
      </label>
      <button
        type="button"
        className={`${BUTTON} bg-blue-700 text-white hover:bg-blue-600`}
        data-testid={`desk-quote-${rfq.rfqId}`}
        onClick={() =>
          act({
            action: "desk-quote",
            body: { bid: Number(bid.value), offer: Number(offer.value), hedge: hedge.value },
          })
        }
      >
        {q.status === "PENDING" ? "Quote" : "Re-quote"}
      </button>
      <button
        type="button"
        className={`${BUTTON} bg-panel text-muted hover:text-default`}
        data-testid={`desk-decline-${rfq.rfqId}`}
        onClick={() => act({ action: "desk-decline" })}
      >
        Decline
      </button>
    </div>
  );
}

function CounterAnswer({ rfq, q, act }: { rfq: RatesRfq; q: DealerQuote; act: Act }) {
  if (q.status !== "COUNTERED" || !q.counter) return null;
  const verb = q.counter.side === "buy" ? "buy" : "sell";
  return (
    <div
      className="flex items-center gap-1 text-[11px] text-amber-300"
      data-testid={`desk-counter-${rfq.rfqId}`}
    >
      <span className="flex-1">
        Client counters: {verb} at {level(q.counter.level, rfq.basis)} {rfq.unit}
      </span>
      <button
        type="button"
        className={`${BUTTON} bg-emerald-800 text-white`}
        data-testid={`desk-accept-${rfq.rfqId}`}
        onClick={() => act({ action: "desk-counter", body: { accept: true } })}
      >
        Accept
      </button>
      <button
        type="button"
        className={`${BUTTON} bg-red-900 text-white`}
        onClick={() => act({ action: "desk-counter", body: { accept: false } })}
      >
        Reject
      </button>
    </div>
  );
}

function Outcome({ rfq, q }: { rfq: RatesRfq; q: DealerQuote }) {
  if (!rfq.fill) return <span className={STATUS_CLASS[q.status]}>{STATUS_LABELS[q.status]}</span>;
  return (
    <span className="text-emerald-400">
      Won at {level(rfq.fill.level, rfq.basis)} · cover {level(rfq.cover, rfq.basis)} · booked{" "}
      {(rfq.fill.tradeIds ?? []).join(" + ")}
    </span>
  );
}

/** The client chat on an RFQ, opened on request so browsing the blotter joins nothing. */
function DeskThread({ rfqId }: { rfqId: string }) {
  const open = useSignal(false);
  if (open.value) return <RfqThread rfqId={rfqId} />;
  return (
    <button
      type="button"
      className={`${BUTTON} self-start`}
      data-testid={`desk-chat-${rfqId}`}
      onClick={() => {
        open.value = true;
      }}
    >
      Chat with client
    </button>
  );
}

function DeskRfq({ rfq, q }: { rfq: RatesRfq; q: DealerQuote }) {
  const [actOn, state] = useActOnRatesRfqMutation();
  const act: Act = (req) => {
    void actOn({ rfqId: rfq.rfqId, ...req });
  };
  const open = isOpen(rfq, q);
  return (
    <li
      className="flex flex-col gap-1 rounded border border-divider p-2"
      data-testid={`desk-rfq-${rfq.rfqId}`}
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate font-semibold text-secondary">{rfq.description}</span>
        <span className={`rounded px-1 text-[10px] ${STATE_CLASS[rfq.state]}`}>
          {rfq.state === "QUOTING" ? `${secondsLeft(rfq, Date.now())}s` : rfq.state}
        </span>
      </div>
      <div className="text-[10px] text-muted">
        {rfq.rfqId} · {rfq.requesterId} · {sideLabel(rfq)} · mid {level(rfq.mid, rfq.basis)}{" "}
        {rfq.unit}
      </div>
      {open ? <QuoteForm rfq={rfq} q={q} act={act} /> : <Outcome rfq={rfq} q={q} />}
      <CounterAnswer rfq={rfq} q={q} act={act} />
      {state.error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </p>
      )}
      <DeskThread rfqId={rfq.rfqId} />
    </li>
  );
}

/** Client RFQs that name the VETA desk, newest first; the desk sees only its own quote. */
export function RfqDesk() {
  const { data = [] } = useListRatesRfqsQuery(undefined, { pollingInterval: 1_000 });
  const rows = data
    .filter((r) => r.requesterRole === "external-client")
    .map((rfq) => ({ rfq, q: deskQuote(rfq) }))
    .filter((r): r is { rfq: RatesRfq; q: DealerQuote } => r.q !== undefined);
  if (rows.length === 0) {
    return (
      <p className="text-muted" data-testid="desk-none">
        No client RFQs for the desk.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="rfq-desk">
      {rows.map(({ rfq, q }) => (
        <DeskRfq key={rfq.rfqId} rfq={rfq} q={q} />
      ))}
    </ul>
  );
}
