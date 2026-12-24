/**
 * Prices rates products through the analytics service, which owns the pricing models.
 * Analytics exits when idle and restarts, so a refused connection is retried briefly.
 */

import type { Pricer } from "./rates-products.ts";

export class PricingError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const RETRY_DELAYS_MS = [250, 1_000, 2_000];
const TIMEOUT_MS = 5_000;

type Post = (url: string, body: string) => Promise<Response>;

const defaultPost: Post = (url, body) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** POSTs, retrying while the connection fails (not on HTTP errors). */
async function postWithRetry(post: Post, url: string, body: string, delays: number[]) {
  try {
    return await post(url, body);
  } catch (err) {
    const [next, ...rest] = delays;
    if (next === undefined) throw new PricingError(`analytics unreachable: ${String(err)}`, 503);
    await sleep(next);
    return postWithRetry(post, url, body, rest);
  }
}

async function errorText(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" ? body.error : `analytics returned ${res.status}`;
}

export function createAnalyticsPricer(
  baseUrl: string,
  post: Post = defaultPost,
  retryDelaysMs: number[] = RETRY_DELAYS_MS
): Pricer {
  const call = async <T>(path: string, req: unknown): Promise<T> => {
    const res = await postWithRetry(post, `${baseUrl}${path}`, JSON.stringify(req), retryDelaysMs);
    if (!res.ok) throw new PricingError(await errorText(res), res.status);
    return (await res.json()) as T;
  };
  return {
    swap: (req) => call("/swap", req),
    option: (req) => call("/rate-option", req),
    strategy: (req) => call("/rate-option-strategy", req),
  };
}
