import { useSignal } from "@preact/signals-react";
import type { LoadTestResult } from "@veta/frontend/store/gatewayApi.ts";
import { useRunLoadTestMutation } from "@veta/frontend/store/gatewayApi.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";

const STRATEGIES = ["LIMIT", "TWAP", "POV", "VWAP", "ICEBERG", "SNIPER", "ARRIVAL_PRICE"] as const;

interface LocalLoadTestResult extends LoadTestResult {
  jobId: string;
}

export function LoadTestPanel() {
  const user = useAppSelector((s) => s.auth.user);

  const orderCount = useSignal(100);
  const strategy = useSignal<string>("LIMIT");
  const symbols = useSignal("AAPL,MSFT,GOOGL,AMZN,TSLA");
  const lastResult = useSignal<LocalLoadTestResult | null>(null);
  const error = useSignal<string | null>(null);

  const [runLoadTest, { isLoading: isRunning }] = useRunLoadTestMutation();

  if (user?.role !== "admin") {
    return (
      <div className="flex flex-col h-full bg-page text-default text-xs">
        <div className="px-4 py-2.5 border-b border-panel shrink-0">
          <div className="flex items-baseline gap-2">
            <span className="text-[11px] font-semibold text-secondary uppercase tracking-wide">
              Load Test
            </span>
            <span className="text-[10px] text-subtle">
              Admin only, injects bulk orders into the live pipeline
            </span>
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center space-y-1">
            <div className="text-[13px] font-semibold text-amber-400">Admin access required</div>
            <div className="text-[11px] text-subtle">
              You must be logged in as an admin to use the load test runner.
            </div>
          </div>
        </div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    error.value = null;
    lastResult.value = null;

    const symbolsArray = symbols.value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await runLoadTest({
      orderCount: orderCount.value,
      strategy: strategy.value,
      symbols: symbolsArray,
    });

    if ("data" in res) {
      lastResult.value = res.data as LocalLoadTestResult;
    } else if ("error" in res) {
      const err = res.error;
      if (err && "status" in err) {
        const data = (err as { status: number; data?: { error?: string } }).data;
        error.value =
          data?.error ?? `Request failed with status ${(err as { status: number }).status}`;
      } else {
        error.value = "Network error, request failed";
      }
    }
  }

  return (
    <div className="flex flex-col h-full bg-page text-default text-xs">
      <div className="px-4 py-2.5 border-b border-panel shrink-0">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold text-secondary uppercase tracking-wide">
            Load Test
          </span>
          <span className="text-[10px] text-subtle">
            Admin only, injects bulk orders into the live pipeline
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">
        <div className="rounded border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-[10px] text-amber-400 leading-relaxed">
          <span className="font-semibold">Warning:</span> This will submit real orders to the
          trading pipeline. Use in simulation only.
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <label
              htmlFor="lt-order-count"
              className="block text-[10px] text-muted uppercase tracking-wide font-medium"
            >
              Order Count
            </label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                aria-label="Order count"
                min={1}
                max={500}
                step={10}
                value={orderCount.value}
                onChange={(e) => {
                  orderCount.value = Number(e.target.value);
                }}
                disabled={isRunning}
                className="flex-1 accent-blue-500 disabled:opacity-50"
              />
              <input
                id="lt-order-count"
                type="number"
                min={1}
                max={500}
                step={10}
                value={orderCount.value}
                onChange={(e) => {
                  orderCount.value = Math.min(500, Math.max(1, Number(e.target.value)));
                }}
                disabled={isRunning}
                className="w-16 bg-panel border border-divider rounded px-2 py-1 text-[11px] text-secondary tabular-nums text-right disabled:opacity-50"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="lt-strategy"
              className="block text-[10px] text-muted uppercase tracking-wide font-medium"
            >
              Strategy
            </label>
            <select
              id="lt-strategy"
              value={strategy.value}
              onChange={(e) => {
                strategy.value = e.target.value;
              }}
              disabled={isRunning}
              className="w-full bg-panel border border-divider rounded px-2 py-1.5 text-[11px] text-secondary disabled:opacity-50"
            >
              {STRATEGIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="lt-symbols"
              className="block text-[10px] text-muted uppercase tracking-wide font-medium"
            >
              Symbols (comma-separated)
            </label>
            <input
              id="lt-symbols"
              type="text"
              value={symbols.value}
              onChange={(e) => {
                symbols.value = e.target.value;
              }}
              disabled={isRunning}
              placeholder="AAPL,MSFT,GOOGL,AMZN,TSLA"
              className="w-full bg-panel border border-divider rounded px-2 py-1.5 text-[11px] text-secondary font-mono placeholder:text-subtle disabled:opacity-50"
            />
          </div>

          <button
            type="submit"
            disabled={isRunning}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded bg-blue-700 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-[11px] font-semibold text-white transition-colors"
          >
            {isRunning && (
              <svg
                className="animate-spin h-3 w-3 text-white"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
            )}
            {isRunning ? "Submitting…" : "Run Load Test"}
          </button>
        </form>

        {!isRunning && lastResult.value && (
          <div className="rounded border border-emerald-700/50 bg-emerald-950/30 px-3 py-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-emerald-400">Job submitted</div>
            <div className="space-y-0.5 text-[10px] text-label">
              {"jobId" in lastResult.value && (
                <div>
                  <span className="text-subtle">Job ID:</span>{" "}
                  <span className="font-mono text-default">{lastResult.value.jobId}</span>
                </div>
              )}
              <div>
                <span className="text-subtle">Orders submitted:</span>{" "}
                <span className="tabular-nums text-default">
                  {lastResult.value.submitted.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-subtle">Strategy:</span>{" "}
                <span className="font-mono text-default">{lastResult.value.strategy}</span>
              </div>
              <div>
                <span className="text-subtle">Symbols:</span>{" "}
                <span className="font-mono text-default">
                  {lastResult.value.symbols.join(", ")}
                </span>
              </div>
            </div>
            <div className="pt-1 text-[10px] text-subtle leading-relaxed">
              Orders are injected via the message bus. Fill results appear in the Order Blotter
              within ~30 seconds.
            </div>
          </div>
        )}

        {!isRunning && error.value && (
          <div className="rounded border border-red-700/50 bg-red-950/30 px-3 py-2 text-[10px] text-red-400 leading-relaxed">
            <span className="font-semibold">Error:</span> {error.value}
          </div>
        )}
      </div>
    </div>
  );
}
