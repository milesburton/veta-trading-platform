import { type Signal, useSignal } from "@preact/signals-react";
import {
  buildProduct,
  Choice,
  type ProductForm,
  ProductTerms,
  useProductForm,
} from "@veta/frontend/components/rates-book/ProductTerms.tsx";
import {
  errorText,
  INPUT,
  money,
  premium,
  signClass,
} from "@veta/frontend/components/rates-book/ratesFormat.ts";
import {
  useBookRatesTradeMutation,
  useGetRatesCatalogueQuery,
  usePriceRatesProductMutation,
} from "@veta/frontend/store/ratesBookApi.ts";
import type { BookTradeRequest, RatesQuote, TradeSide } from "@veta/frontend/types/ratesBook.ts";

interface Form extends ProductForm {
  side: Signal<TradeSide>;
  counterparty: Signal<string>;
  book: Signal<string>;
  hedge: Signal<boolean>;
}

const FALLBACK_BOOKS = ["RATES-SWAPS", "RATES-VOL", "RATES-HEDGE"];

function useForm(): Form {
  return {
    ...useProductForm(),
    side: useSignal<TradeSide>("buy"),
    counterparty: useSignal(""),
    book: useSignal(""),
    hedge: useSignal(false),
  };
}

const request = (f: Form): BookTradeRequest => ({
  product: buildProduct(f),
  side: f.side.value,
  ...(f.counterparty.value.trim() ? { counterparty: f.counterparty.value.trim() } : {}),
  ...(f.book.value ? { book: f.book.value } : {}),
  deltaHedge: f.hedge.value,
});

function Booking({ f, books }: { f: Form; books: string[] }) {
  return (
    <div className="grid grid-cols-3 items-end gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-label">Counterparty</span>
        <input
          className={INPUT}
          value={f.counterparty.value}
          placeholder="Street"
          data-testid="rates-counterparty"
          onChange={(e) => {
            f.counterparty.value = e.target.value;
          }}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-label">Book</span>
        <select
          className={INPUT}
          value={f.book.value}
          data-testid="rates-book-select"
          onChange={(e) => {
            f.book.value = e.target.value;
          }}
        >
          <option value="">Default</option>
          {books.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1 pb-1 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={f.hedge.value}
          data-testid="rates-hedge"
          onChange={(e) => {
            f.hedge.value = e.target.checked;
          }}
        />
        Delta hedge
      </label>
    </div>
  );
}

const GREEKS: { key: "delta" | "dv01" | "vega" | "theta"; label: string }[] = [
  { key: "delta", label: "Delta /bp" },
  { key: "dv01", label: "DV01" },
  { key: "vega", label: "Vega /pt" },
  { key: "theta", label: "Theta /day" },
];

function QuoteView({ q }: { q: RatesQuote }) {
  return (
    <div
      className="flex flex-col gap-2 rounded border border-divider p-2"
      data-testid="rates-quote"
    >
      <div className="font-semibold text-secondary">{q.description}</div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="PV (our side)" value={money(q.mark.pv)} className={signClass(q.mark.pv)} />
        <Stat label="Premium" value={premium(q.mark.premium, q.mark.premiumUnit)} />
        <Stat label="Status" value={q.mark.matured ? "Expired" : "Live"} />
        {GREEKS.map((g) => (
          <Stat key={g.key} label={g.label} value={money(q.mark[g.key])} />
        ))}
      </div>
      {q.hedge && (
        <div className="text-[11px] text-muted" data-testid="rates-hedge-suggestion">
          Delta hedge: {q.hedge.description}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-label">{label}</span>
      <span className={`font-mono ${className ?? ""}`}>{value}</span>
    </div>
  );
}

function Actions({ busy, onPreview }: { busy: boolean; onPreview: () => void }) {
  return (
    <div className="flex gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onPreview}
        data-testid="rates-preview-btn"
        className="flex-1 rounded bg-panel py-1.5 text-xs font-semibold text-default disabled:opacity-50"
      >
        Price
      </button>
      <button
        type="submit"
        disabled={busy}
        data-testid="rates-book-btn"
        className="flex-1 rounded bg-blue-600 py-1.5 text-xs font-semibold text-white hover:brightness-90 disabled:opacity-50"
      >
        Book trade
      </button>
    </div>
  );
}

const SIDES: { id: TradeSide; label: string }[] = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];

function Terms({ f, onChange }: { f: Form; onChange: () => void }) {
  const { data } = useGetRatesCatalogueQuery();
  return (
    <>
      <ProductTerms f={f} onChange={onChange}>
        {f.kind.value !== "irs" && (
          <Choice options={SIDES} value={f.side} label="Side" testId="rates-side" />
        )}
      </ProductTerms>
      <Booking f={f} books={data?.books ?? FALLBACK_BOOKS} />
    </>
  );
}

export function RatesTicket() {
  const f = useForm();
  const quote = useSignal<RatesQuote | null>(null);
  const booked = useSignal<string | null>(null);
  const [price, priceState] = usePriceRatesProductMutation();
  const [book, bookState] = useBookRatesTradeMutation();
  const error = priceState.error ?? bookState.error;

  async function onPreview() {
    booked.value = null;
    quote.value = await price(request(f))
      .unwrap()
      .catch(() => null);
  }

  async function onBook(e: React.FormEvent) {
    e.preventDefault();
    const res = await book(request(f))
      .unwrap()
      .catch(() => null);
    booked.value = res ? `Booked ${res.trades.map((t) => t.tradeId).join(" + ")}` : null;
  }

  return (
    <form onSubmit={onBook} className="flex flex-col gap-2" noValidate data-testid="rates-ticket">
      <Terms
        f={f}
        onChange={() => {
          quote.value = null;
        }}
      />
      <Actions busy={priceState.isLoading || bookState.isLoading} onPreview={onPreview} />
      {error && (
        <p className="text-[10px] text-red-400" role="alert">
          Error: {errorText(error)}
        </p>
      )}
      {booked.value && (
        <p className="text-[11px] text-emerald-400" data-testid="rates-booked">
          {booked.value}
        </p>
      )}
      {quote.value && <QuoteView q={quote.value} />}
    </form>
  );
}
