import { type Signal, useSignal } from "@preact/signals-react";
import { OFF_BUTTON } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { RfqDesk } from "@veta/frontend/components/rates-rfq/RfqDesk.tsx";
import { RfqMonitor } from "@veta/frontend/components/rates-rfq/RfqMonitor.tsx";
import { RfqRequest } from "@veta/frontend/components/rates-rfq/RfqRequest.tsx";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

type View = "request" | "mine" | "desk";

const VIEWS: { id: View; label: string }[] = [
  { id: "request", label: "Request" },
  { id: "mine", label: "My RFQs" },
  { id: "desk", label: "Desk" },
];

/** Roles that quote client RFQs as the VETA desk. */
const DESK_ROLES = new Set(["trader", "sales", "admin"]);

function ViewPicker({ view, views }: { view: Signal<View>; views: typeof VIEWS }) {
  return (
    <div className="flex gap-1" role="tablist" aria-label="Rates RFQ view">
      {views.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-testid={`rfq-view-${id}`}
          aria-selected={view.value === id}
          onClick={() => {
            view.value = id;
          }}
          className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
            view.value === id ? "bg-blue-900 text-blue-100" : OFF_BUTTON
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function RatesRfqPanel() {
  const view = useSignal<View>("request");
  const selected = useSignal<string | null>(null);
  const role = useAppSelector((s) => s.auth.user?.role ?? "");
  const views = VIEWS.filter((v) => v.id !== "desk" || DESK_ROLES.has(role));
  const content: Record<View, React.JSX.Element> = {
    request: (
      <RfqRequest
        onSent={(id) => {
          selected.value = id;
          view.value = "mine";
        }}
      />
    ),
    mine: <RfqMonitor selected={selected} />,
    desk: <RfqDesk />,
  };
  return (
    <div
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-primary"
      data-testid="rates-rfq-panel"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-secondary">Rates RFQ · multi-dealer</span>
        <span className="rounded bg-blue-900/40 px-2 py-0.5 text-[10px] text-blue-300">
          Swaps · swaptions · caps · floors
        </span>
      </div>
      <ViewPicker view={view} views={views} />
      {content[view.value]}
    </div>
  );
}
