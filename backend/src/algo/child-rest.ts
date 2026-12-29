/**
 * Per-algo opt-in to resting children (ADR 0018). `ALGO_RESTING_CHILDREN` lists the algos whose
 * passive children carry their own expiry, so the EMS keeps them waiting at their limit price
 * instead of cancelling what does not fill at once. The EMS rests a child only when its own
 * resting flags are on and the child has a limit price.
 */

/** How long a POV or VWAP child waits on the venue (`ALGO_CHILD_REST_MS`, default 5 s). */
export const CHILD_REST_MS = Number(process.env.ALGO_CHILD_REST_MS) || 5_000;

/** The algos named in `ALGO_RESTING_CHILDREN`, upper-cased: "LIMIT,TWAP" opts in those two. */
export function restingAlgos(value = process.env.ALGO_RESTING_CHILDREN): ReadonlySet<string> {
  const names = (value ?? "").split(",").map((name) => name.trim().toUpperCase());
  return new Set(names.filter((name) => name.length > 0));
}

/** The fields to spread into a child order and into its in-flight record. */
export interface ChildRest {
  readonly child: { readonly expiresAt?: number };
  readonly inFlight: { readonly restsUntil?: number };
}

export interface RestRequest {
  readonly limitPrice: number | undefined;
  readonly now: number;
  /** When the parent order expires; a child never rests beyond it. */
  readonly parentExpiresAt: number;
  /** How long the child may wait; Infinity rests it until the parent expires. */
  readonly windowMs: number;
}

const NO_REST: ChildRest = { child: {}, inFlight: {} };

const rested = (until: number): ChildRest => ({
  child: { expiresAt: until },
  inFlight: { restsUntil: until },
});

const optedIn = (algo: string, limitPrice: number | undefined, algos: ReadonlySet<string>) =>
  algos.has(algo) && limitPrice !== undefined;

/** Whether a child of `algo` rests, and until when. Without a limit price it never does. */
export function childRest(
  algo: string,
  request: RestRequest,
  algos: ReadonlySet<string> = restingAlgos()
): ChildRest {
  const until = Math.min(request.parentExpiresAt, request.now + request.windowMs);
  return optedIn(algo, request.limitPrice, algos) && until > request.now ? rested(until) : NO_REST;
}
