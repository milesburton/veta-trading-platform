import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import {
  GUEST_PURGE_BATCH_SQL,
  PURGE_BATCH_SQL,
  purgeAbandonedGuests,
  purgeExpiredSessions,
  runSessionPurge,
  startSessionPurge,
} from "../user-service/session-purge.ts";

function fakePool(batches: number[]) {
  const calls: { sql: string; args: unknown[] }[] = [];
  let released = 0;
  const remaining = [...batches];
  const connect = () =>
    Promise.resolve({
      queryArray: (sql: string, args: unknown[] = []) => {
        calls.push({ sql, args });
        return Promise.resolve({ rowCount: remaining.shift() ?? 0 });
      },
      release: () => {
        released += 1;
      },
    });
  return { connect, calls, released: () => released };
}

test("[session-purge] the batch query deletes only expired rows, bounded by LIMIT", () => {
  assert(PURGE_BATCH_SQL.includes("DELETE FROM users.sessions"));
  assert(PURGE_BATCH_SQL.includes("expires_at < now()"));
  assert(PURGE_BATCH_SQL.includes("LIMIT $1"));
});

test("[session-purge] loops until a short batch, pausing between full batches", async () => {
  const pool = fakePool([3, 3, 1]);
  const pauses: number[] = [];
  const total = await purgeExpiredSessions({
    connect: pool.connect,
    batchSize: 3,
    pauseMs: 7,
    sleep: (ms) => {
      pauses.push(ms);
      return Promise.resolve();
    },
  });
  assertEquals(total, 7);
  assertEquals(pool.calls.length, 3);
  assertEquals(
    pool.calls.map((c) => c.args),
    [[3], [3], [3]]
  );
  assertEquals(pauses, [7, 7]);
  assertEquals(pool.released(), 3);
});

test("[session-purge] stops after one query when nothing has expired", async () => {
  const pool = fakePool([0]);
  const total = await purgeExpiredSessions({ connect: pool.connect, batchSize: 5 });
  assertEquals(total, 0);
  assertEquals(pool.calls.length, 1);
});

test("[session-purge] a null rowCount counts as zero and ends the loop", async () => {
  const connect = () =>
    Promise.resolve({
      queryArray: () => Promise.resolve({ rowCount: null }),
      release: () => {},
    });
  assertEquals(await purgeExpiredSessions({ connect }), 0);
});

test("[session-purge] runSessionPurge swallows database errors and releases the client", async () => {
  let released = 0;
  const connect = () =>
    Promise.resolve({
      queryArray: () => Promise.reject(new Error("db down")),
      release: () => {
        released += 1;
      },
    });
  await runSessionPurge({ connect });
  assertEquals(released, 2, "both the session and the guest purge ran and released");
});

test("[guest-purge] deletes only guests with no session, with their own rows, bounded by LIMIT", () => {
  const sql = GUEST_PURGE_BATCH_SQL;
  assert(sql.includes("u.role = 'guest'"));
  assert(sql.includes("NOT EXISTS (SELECT 1 FROM users.sessions s WHERE s.user_id = u.id)"));
  assert(sql.includes("LIMIT $1"));
  for (const table of ["trading_limits", "user_preferences", "user_alerts", "shared_workspaces"]) {
    assert(sql.includes(`DELETE FROM users.${table}`), `${table} rows go with the guest`);
  }
  assert(sql.endsWith("DELETE FROM users.users WHERE id IN (SELECT id FROM doomed)"));
});

test("[guest-purge] loops in batches like the session purge", async () => {
  const pool = fakePool([2, 1]);
  const total = await purgeAbandonedGuests({
    connect: pool.connect,
    batchSize: 2,
    sleep: () => Promise.resolve(),
  });
  assertEquals(total, 3);
  assert(pool.calls.every((c) => c.sql === GUEST_PURGE_BATCH_SQL));
});

test("[session-purge] runSessionPurge purges sessions before guests", async () => {
  const pool = fakePool([0, 0]);
  await runSessionPurge({ connect: pool.connect });
  assertEquals(
    pool.calls.map((c) => c.sql),
    [PURGE_BATCH_SQL, GUEST_PURGE_BATCH_SQL]
  );
});

test("[session-purge] startSessionPurge runs at once, then on the interval, and stops", async () => {
  const pool = fakePool([]);
  const stop = startSessionPurge({ connect: pool.connect }, 10);
  await new Promise((resolve) => setTimeout(resolve, 35));
  stop();
  const runs = pool.calls.length;
  assert(runs >= 3, `expected at least 3 runs, got ${runs}`);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertEquals(pool.calls.length, runs);
});

test("[session-purge] a run still in progress makes the next tick skip", async () => {
  let started = 0;
  let finish: () => void = () => {};
  const connect = () =>
    Promise.resolve({
      queryArray: () => {
        started += 1;
        return new Promise<{ rowCount: number }>((resolve) => {
          finish = () => resolve({ rowCount: 0 });
        });
      },
      release: () => {},
    });
  const stop = startSessionPurge({ connect }, 5);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertEquals(started, 1);
  finish();
  stop();
});
