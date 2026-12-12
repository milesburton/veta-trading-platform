import type { ServiceState } from "@veta/frontend/types.ts";

const STATE_LABEL: Record<ServiceState, string> = {
  ok: "OK",
  warn: "Warning",
  error: "Error",
  starting: "Starting",
  standby: "Standby",
  unknown: "Unknown",
};

export function StatusDot({ state, className = "" }: { state: ServiceState; className?: string }) {
  function cls(s: ServiceState) {
    if (s === "ok") return "bg-emerald-400 shadow-[0_0_6px_#34d399]";
    if (s === "warn") return "bg-amber-400 shadow-[0_0_6px_#fbbf24]";
    if (s === "error") return "bg-red-500 shadow-[0_0_6px_#f87171]";
    if (s === "starting") return "bg-sky-400 shadow-[0_0_6px_#38bdf8] animate-pulse";
    return "bg-muted";
  }

  return (
    <span
      role="img"
      aria-label={STATE_LABEL[state] ?? state}
      className={`inline-block w-1.5 h-1.5 rounded-full ${cls(state)} ${className}`}
    />
  );
}
