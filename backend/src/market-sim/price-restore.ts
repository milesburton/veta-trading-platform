// Restores the last published prices after a restart, so marks stay continuous across deploys
// (#1605). The journal often restarts in the same deploy, so this retries before giving up.

export type LatestCloses = () => Promise<Record<string, number>>;

export interface RestoreDeps {
  fetchLatest: LatestCloses;
  seed: (symbol: string, price: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface RestoreOptions {
  attempts?: number;
  firstDelayMs?: number;
  maxDelayMs?: number;
}

export type RestoreResult =
  | { outcome: "restored"; seeded: number; attempts: number }
  | { outcome: "empty"; attempts: number }
  | { outcome: "failed"; attempts: number; error: string };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const seedKnown = (
  closes: Record<string, number>,
  symbols: ReadonlySet<string>,
  deps: RestoreDeps
) =>
  Object.entries(closes).filter(([symbol, close]) => {
    const usable = symbols.has(symbol) && close > 0;
    if (usable) deps.seed(symbol, close);
    return usable;
  }).length;

const outcomeOf = (seeded: number, attempts: number): RestoreResult =>
  seeded > 0 ? { outcome: "restored", seeded, attempts } : { outcome: "empty", attempts };

interface Attempt {
  symbols: ReadonlySet<string>;
  deps: RestoreDeps;
  sleep: (ms: number) => Promise<void>;
  attempts: number;
  delayFor: (attempt: number) => number;
}

async function attemptRestore(attempt: number, ctx: Attempt): Promise<RestoreResult> {
  const closes = await ctx.deps.fetchLatest().catch((err: Error) => err);
  if (!(closes instanceof Error))
    return outcomeOf(seedKnown(closes, ctx.symbols, ctx.deps), attempt);
  if (attempt >= ctx.attempts)
    return { outcome: "failed", attempts: attempt, error: closes.message };
  await ctx.sleep(ctx.delayFor(attempt));
  return attemptRestore(attempt + 1, ctx);
}

/** Seeds every known symbol from the journal's latest closes, retrying with backoff. */
export const restorePrices = (
  symbols: readonly string[],
  deps: RestoreDeps,
  { attempts = 8, firstDelayMs = 2_000, maxDelayMs = 30_000 }: RestoreOptions = {}
): Promise<RestoreResult> =>
  attemptRestore(1, {
    symbols: new Set(symbols),
    deps,
    sleep: deps.sleep ?? wait,
    attempts,
    delayFor: (attempt) => Math.min(firstDelayMs * 2 ** (attempt - 1), maxDelayMs),
  });

/** Reads `GET /candles/latest`; any non-200 counts as "journal not ready yet". */
export const journalLatestCloses =
  (journalUrl: string, fetchFn: typeof fetch = fetch): LatestCloses =>
  async () => {
    const res = await fetchFn(`${journalUrl}/candles/latest`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`journal answered ${res.status}`);
    return (await res.json()) as Record<string, number>;
  };
