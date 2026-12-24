import type { Signal } from "@preact/signals-react";
import { OFF_BUTTON } from "@veta/frontend/components/rates-book/ratesFormat.ts";

/** A row of view tabs for a panel; each tab's test id is `${testId}-${id}`. */
export function ViewTabs<T extends string>({
  view,
  views,
  label,
  testId,
}: {
  view: Signal<T>;
  views: { id: T; label: string }[];
  label: string;
  testId: string;
}) {
  return (
    <div className="flex gap-1" role="tablist" aria-label={label}>
      {views.map(({ id, label: text }) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-testid={`${testId}-${id}`}
          aria-selected={view.value === id}
          onClick={() => {
            view.value = id;
          }}
          className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
            view.value === id ? "bg-blue-900 text-blue-100" : OFF_BUTTON
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
