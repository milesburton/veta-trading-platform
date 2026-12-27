import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { type BatchRunner, backfillMasks, toBatchResult } from "../journal/mask-backfill.ts";

test("[mask-backfill] walks batches in id order until none are left", async () => {
  const pages = [
    { lastId: 5, updated: 4 },
    { lastId: 9, updated: 3 },
    { lastId: null, updated: 0 },
  ];
  const calls: number[][] = [];
  const pauses: number[] = [];
  const runBatch: BatchRunner = (afterId, upToId, limit) => {
    calls.push([afterId, upToId, limit]);
    return Promise.resolve(pages[calls.length - 1]);
  };
  const updated = await backfillMasks(runBatch, 9, {
    batchSize: 5,
    pauseMs: 7,
    sleep: (ms) => Promise.resolve(void pauses.push(ms)),
  });
  assertEquals(updated, 7);
  assertEquals(calls, [
    [0, 9, 5],
    [5, 9, 5],
    [9, 9, 5],
  ]);
  assertEquals(pauses, [7, 7]);
});

test("[mask-backfill] reads the batch row, including an empty batch", () => {
  assertEquals(toBatchResult(["12", "3"]), { lastId: 12, updated: 3 });
  assertEquals(toBatchResult([null, 0n]), { lastId: null, updated: 0 });
  assertEquals(toBatchResult(undefined), { lastId: null, updated: 0 });
});
