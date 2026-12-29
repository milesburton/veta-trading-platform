import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { login, submitOrderViaWs } from "./testcontainers/auth.ts";
import { startStack, type TestStack } from "./testcontainers/services.ts";

/**
 * ADR 0018: with the EMS resting flags on and LIMIT opted in (ALGO_RESTING_CHILDREN), a LIMIT
 * child priced at the mid, below the asks, rests on the venue instead of cancelling what does
 * not fill at once, and the parent is never over-filled.
 */

const SHOULD_RUN = process.env.RUN_TESTCONTAINERS === "1";
const T = (ms = 15_000) => AbortSignal.timeout(ms);
const QUANTITY = 9_000;

const SERVICES = [
  "market-sim",
  "ems",
  "oms",
  "limit-strategy",
  "user-service",
  "journal",
  "gateway",
] as const;

interface BlotterRow {
  children: { id: string }[];
}

interface Progress {
  filledQty: number;
  filledChildIds: string[];
  doneChildIds: string[];
}

function url(stack: TestStack, name: keyof TestStack["urls"]): string {
  const u = stack.urls[name];
  if (!u) throw new Error(`${name} URL not in stack`);
  return u;
}

async function getJson<R>(target: string, init: RequestInit = { signal: T() }): Promise<R | null> {
  const res = await fetch(target, init).catch(() => null);
  if (!res?.ok) {
    await res?.body?.cancel();
    return null;
  }
  return (await res.json()) as R;
}

/** The first child's id for an order, from the order blotter. */
async function firstChildId(journal: string, clientOrderId: string): Promise<string | null> {
  const page = await getJson<{ rows: BlotterRow[] }>(`${journal}/grid/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      gridId: "orderBlotter",
      filterExpr: {
        kind: "group",
        id: "g1",
        join: "AND",
        rules: [{ kind: "rule", id: "r1", field: "id", op: "=", value: clientOrderId }],
      },
      sortField: null,
      sortDir: null,
      offset: 0,
      limit: 1,
    }),
    signal: T(20_000),
  });
  return page?.rows[0]?.children[0]?.id ?? null;
}

async function priceOf(stack: TestStack, token: string, symbol: string): Promise<number> {
  const res = await fetch(`${url(stack, "gateway")}/assets`, {
    headers: { cookie: `veta_user=${token}` },
    signal: T(),
  });
  const assets = res.ok ? ((await res.json()) as { symbol: string; price: number }[]) : [];
  return assets.find((a) => a.symbol === symbol)?.price ?? 190;
}

async function waitFor<R>(
  label: string,
  maxMs: number,
  probe: () => Promise<R | null>
): Promise<R> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== null) return value;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} not seen within ${maxMs}ms`);
}

test({
  name: "LIMIT children rest on the venue when opted in (testcontainers)",
  ignore: !SHOULD_RUN,
  async fn(t) {
    const stack = await startStack({
      services: [...SERVICES],
      startupTimeoutMs: 90_000,
      perServiceEnv: {
        ems: { EMS_RESTING_ORDERS: "true" },
        "limit-strategy": { ALGO_RESTING_CHILDREN: "LIMIT" },
      },
    });
    const ems = url(stack, "ems");
    const journal = url(stack, "journal");
    try {
      await t.step("a LIMIT child priced at the mid rests", async () => {
        // alice's $1M daily notional is below this order; the full trader allows $5M.
        const token = await login(stack, "test-full-trader");
        const px = await priceOf(stack, token, "AAPL");
        const submitted = await submitOrderViaWs(stack, token, {
          asset: "AAPL",
          side: "BUY",
          quantity: QUANTITY,
          // At the mid: the algo triggers once the price touches it, and the asks sit above it.
          limitPrice: px * 1.0002,
          strategy: "LIMIT",
        });
        assertEquals(submitted.event, "orderAck", `not accepted: ${JSON.stringify(submitted)}`);
        const { clientOrderId } = submitted;
        const childId = await waitFor("the LIMIT child", 60_000, () =>
          firstChildId(journal, clientOrderId)
        );
        // LIMIT child ids are `${parentOrderId}-lim-${ts}` (limit-strategy.ts).
        const orderId = childId.split("-lim-")[0];

        const health = await waitFor("a resting order in EMS /health", 60_000, async () => {
          const h = await getJson<{ resting?: { enabled: boolean; orders: number } }>(
            `${ems}/health`
          );
          return h?.resting && h.resting.orders > 0 ? h.resting : null;
        });
        assert(health.enabled, "EMS reports resting disabled");

        // A resting child fills many times as maker and is never over-filled. It may fill
        // in full before the check (CI's market is quick), and only then is it done.
        await new Promise((r) => setTimeout(r, 5_000));
        const progress = await getJson<Progress>(
          `${journal}/journal/order/${encodeURIComponent(orderId)}/progress`
        );
        assert(progress, "journal progress unavailable");
        assert(progress.filledQty <= QUANTITY, `over-filled: ${progress.filledQty}`);
        const fills = progress.filledChildIds.filter((id) => id === childId).length;
        assert(
          fills > 1,
          `child ${childId} filled once, as an IOC would: ${JSON.stringify(progress)}`
        );
        assert(
          !progress.doneChildIds.includes(childId) || progress.filledQty === QUANTITY,
          `child ${childId} done before it filled: ${JSON.stringify(progress)}`
        );
      });
    } catch (err) {
      process.stderr.write(`\n--- service logs ---\n${stack.dumpLogs()}`);
      throw err;
    } finally {
      await stack.teardown();
    }
  },
});
