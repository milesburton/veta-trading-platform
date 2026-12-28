import type { ServiceState } from "@veta/frontend/types.ts";

const STATE_LABEL: Record<ServiceState, string> = {
  ok: "OK",
  warn: "Warning",
  error: "Error",
  starting: "Starting",
  standby: "Standby",
  unknown: "Unknown",
};

// WCAG 1.4.1: each state has its own shape as well as its own colour.
const STATE_SHAPE: Record<ServiceState, string> = {
  ok: "rounded-full bg-emerald-400",
  warn: "rotate-45 bg-amber-400",
  error: "bg-red-500",
  starting: "rounded-full border border-sky-400 animate-pulse",
  standby: "rounded-full border border-muted",
  unknown: "rounded-full border border-muted",
};

export function StatusDot({ state, className = "" }: { state: ServiceState; className?: string }) {
  const label = STATE_LABEL[state] ?? state;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-shape={state}
      className={`inline-block w-2 h-2 ${STATE_SHAPE[state] ?? STATE_SHAPE.unknown} ${className}`}
    />
  );
}
