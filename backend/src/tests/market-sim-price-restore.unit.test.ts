import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { journalLatestCloses, restorePrices } from "../market-sim/price-restore.ts";

const recorder = () => {
  const seeded: [string, number][] = [];
  const pauses: number[] = [];
  return {
    seeded,
    pauses,
    seed: (symbol: string, price: number) => void seeded.push([symbol, price]),
    sleep: (ms: number) => Promise.resolve(void pauses.push(ms)),
  };
};

test("[price-restore] seeds known symbols with a positive close", async () => {
  const r = recorder();
  const result = await restorePrices(["AAPL", "MSFT"], {
    ...r,
    fetchLatest: () => Promise.resolve({ AAPL: 333.5, MSFT: 0, GONE: 12 }),
  });
  assertEquals(result, { outcome: "restored", seeded: 1, attempts: 1 });
  assertEquals(r.seeded, [["AAPL", 333.5]]);
});

test("[price-restore] retries with backoff while the journal restarts", async () => {
  const r = recorder();
  let calls = 0;
  const fetchLatest = () =>
    ++calls < 4 ? Promise.reject(new Error("refused")) : Promise.resolve({ AAPL: 200 });
  const result = await restorePrices(
    ["AAPL"],
    { ...r, fetchLatest },
    { firstDelayMs: 100, maxDelayMs: 300 }
  );
  assertEquals(result, { outcome: "restored", seeded: 1, attempts: 4 });
  assertEquals(r.pauses, [100, 200, 300]);
});

test("[price-restore] reports an empty journal at once and a dead one after every attempt", async () => {
  const r = recorder();
  assertEquals(await restorePrices(["AAPL"], { ...r, fetchLatest: () => Promise.resolve({}) }), {
    outcome: "empty",
    attempts: 1,
  });
  const failed = await restorePrices(
    ["AAPL"],
    { ...r, fetchLatest: () => Promise.reject(new Error("down")) },
    { attempts: 3, firstDelayMs: 1 }
  );
  assertEquals(failed, { outcome: "failed", attempts: 3, error: "down" });
  assertEquals(r.pauses, [1, 2]);
});

test("[price-restore] a non-200 from the journal counts as not ready", async () => {
  const ok = journalLatestCloses("http://j", () =>
    Promise.resolve(new Response(JSON.stringify({ AAPL: 1 }), { status: 200 }))
  );
  assertEquals(await ok(), { AAPL: 1 });
  const notReady = journalLatestCloses("http://j", () =>
    Promise.resolve(new Response("", { status: 503 }))
  );
  const error = await notReady().catch((err: Error) => err.message);
  assertEquals(error, "journal answered 503");
});
