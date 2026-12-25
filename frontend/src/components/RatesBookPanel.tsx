import { type Signal, useSignal } from "@preact/signals-react";
import { RatesBlotter } from "@veta/frontend/components/rates-book/RatesBlotter.tsx";
import { OFF_BUTTON } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { RatesPositions } from "@veta/frontend/components/rates-book/RatesPositions.tsx";
import { RatesPostTrade } from "@veta/frontend/components/rates-book/RatesPostTrade.tsx";
import { RatesTicket } from "@veta/frontend/components/rates-book/RatesTicket.tsx";

type View = "ticket" | "blotter" | "positions" | "post-trade";

const VIEWS: { id: View; label: string }[] = [
  { id: "ticket", label: "Ticket" },
  { id: "blotter", label: "Blotter" },
  { id: "positions", label: "Positions" },
  { id: "post-trade", label: "Post-trade" },
];

function ViewPicker({ view }: { view: Signal<View> }) {
  return (
    <div className="grid grid-cols-4 gap-1" role="tablist" aria-label="Rates book view">
      {VIEWS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-testid={`rates-view-${id}`}
          aria-selected={view.value === id}
          onClick={() => {
            view.value = id;
          }}
          className={`rounded py-1 text-[11px] font-semibold transition-colors ${
            view.value === id ? "bg-blue-900 text-blue-100" : OFF_BUTTON
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const CONTENT: Record<View, () => React.JSX.Element> = {
  ticket: RatesTicket,
  blotter: RatesBlotter,
  positions: RatesPositions,
  "post-trade": RatesPostTrade,
};

export function RatesBookPanel() {
  const view = useSignal<View>("ticket");
  const Content = CONTENT[view.value];
  return (
    <div
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary"
      data-testid="rates-book-panel"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Rates Book · swaps & options</span>
        <span className="rounded bg-blue-900/40 px-2 py-0.5 text-[10px] text-blue-300">
          SOFR · SONIA · €STR
        </span>
      </div>
      <ViewPicker view={view} />
      <Content />
    </div>
  );
}
