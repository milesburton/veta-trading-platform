import { type Signal, useSignal } from "@preact/signals-react";
import {
  buildProduct,
  Choice,
  isBermudanForm,
  ProductTerms,
  useProductForm,
} from "@veta/frontend/components/rates-book/ProductTerms.tsx";
import { errorText, INPUT, OFF_BUTTON } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { BASES, BASIS_LABELS } from "@veta/frontend/components/rates-rfq/rfqFormat.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useListRatesDealersQuery,
  useSendRatesRfqMutation,
} from "@veta/frontend/store/ratesRfqApi.ts";
import type { TradeSide } from "@veta/frontend/types/ratesBook.ts";
import type { QuoteBasis, RatesDealer } from "@veta/frontend/types/ratesRfq.ts";

type SideChoice = "two-way" | TradeSide;

const SIDES: { id: SideChoice; label: string }[] = [
  { id: "two-way", label: "Two-way" },
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];
const TTLS = [15, 30, 45, 60, 90, 120];
const MAX_PANEL = 5;
const DESK_ID = "VETA";

function toggle(panel: Signal<string[]>, id: string) {
  const on = panel.value.includes(id);
  if (on) panel.value = panel.value.filter((x) => x !== id);
  else if (panel.value.length < MAX_PANEL) panel.value = [...panel.value, id];
}

function DealerPicker({ dealers, panel }: { dealers: RatesDealer[]; panel: Signal<string[]> }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-label">
        Dealer panel ({panel.value.length}/{MAX_PANEL})
      </span>
      <div className="grid grid-cols-3 gap-1" role="group" aria-label="Dealer panel">
        {dealers.map((d) => (
          <button
            key={d.id}
            type="button"
            data-testid={`rfq-dealer-${d.id}`}
            aria-pressed={panel.value.includes(d.id)}
            onClick={() => toggle(panel, d.id)}
            className={`truncate rounded px-1 py-1 text-[11px] font-semibold transition-colors ${
              panel.value.includes(d.id) ? "bg-blue-700 text-white" : OFF_BUTTON
            }`}
            title={d.name}
          >
            {d.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The quote basis; a product that allows only one shows it without a choice. */
function BasisPicker({
  bases,
  basis,
  chosen,
}: {
  bases: QuoteBasis[];
  basis: QuoteBasis;
  chosen: Signal<QuoteBasis>;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Quote basis">
      <span className="w-16 text-label">Quote in</span>
      {bases.map((b) => (
        <button
          key={b}
          type="button"
          data-testid={`rfq-basis-${b}`}
          aria-pressed={basis === b}
          onClick={() => {
            chosen.value = b;
          }}
          className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
            basis === b ? "bg-indigo-700 text-white" : OFF_BUTTON
          }`}
        >
          {BASIS_LABELS[b]}
        </button>
      ))}
    </div>
  );
}

function Settings({
  ttl,
  hedge,
  internal,
}: {
  ttl: Signal<number>;
  hedge: Signal<boolean>;
  internal: boolean;
}) {
  return (
    <div className="grid grid-cols-3 items-end gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-label">Quote for</span>
        <select
          className={INPUT}
          value={ttl.value}
          data-testid="rfq-ttl"
          onChange={(e) => {
            ttl.value = Number(e.target.value);
          }}
        >
          {TTLS.map((s) => (
            <option key={s} value={s}>
              {s}s
            </option>
          ))}
        </select>
      </label>
      {internal && (
        <label className="col-span-2 flex items-center gap-1 pb-1 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={hedge.value}
            data-testid="rfq-hedge"
            onChange={(e) => {
              hedge.value = e.target.checked;
            }}
          />
          Book the delta hedge on a fill
        </label>
      )}
    </div>
  );
}

/** A new multi-dealer RFQ: the product, how to quote it, and who to ask. */
export function RfqRequest({ onSent }: { onSent: (rfqId: string) => void }) {
  const f = useProductForm();
  const side = useSignal<SideChoice>("two-way");
  const chosenBasis = useSignal<QuoteBasis>("premium");
  const panel = useSignal<string[]>(["NBM", "CWY", "MRD"]);
  const ttl = useSignal(45);
  const hedge = useSignal(false);
  const role = useAppSelector((s) => s.auth.user?.role);
  const internal = role !== "external-client";
  const { data: allDealers = [] } = useListRatesDealersQuery();
  const dealers = allDealers.filter((d) => !internal || d.id !== DESK_ID);
  const [send, sendState] = useSendRatesRfqMutation();
  const bases: QuoteBasis[] = isBermudanForm(f) ? ["premium"] : BASES[f.kind.value];
  const basis = bases.includes(chosenBasis.value) ? chosenBasis.value : bases[0];

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const sent = await send({
      product: buildProduct(f),
      ...(side.value === "two-way" ? {} : { side: side.value }),
      basis,
      panel: panel.value,
      ttlSeconds: ttl.value,
      deltaHedge: internal && hedge.value,
    })
      .unwrap()
      .catch(() => null);
    if (sent) onSent(sent.rfqId);
  }

  return (
    <form onSubmit={onSend} className="flex flex-col gap-2" noValidate data-testid="rfq-request">
      <ProductTerms f={f} onChange={() => {}}>
        <Choice options={SIDES} value={side} label="Side" testId="rfq-side" />
        <BasisPicker bases={bases} basis={basis} chosen={chosenBasis} />
      </ProductTerms>
      <DealerPicker dealers={dealers} panel={panel} />
      <Settings ttl={ttl} hedge={hedge} internal={internal} />
      <button
        type="submit"
        disabled={sendState.isLoading || panel.value.length === 0}
        data-testid="rfq-send-btn"
        className="rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:brightness-90 disabled:opacity-50"
      >
        Send RFQ to {panel.value.length} dealer{panel.value.length === 1 ? "" : "s"}
      </button>
      {sendState.error && (
        <p className="text-[10px] text-red-400" role="alert">
          Error: {errorText(sendState.error)}
        </p>
      )}
    </form>
  );
}
