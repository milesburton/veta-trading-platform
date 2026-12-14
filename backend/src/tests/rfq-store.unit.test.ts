import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { createInMemoryRfqStore, createPgRfqStore } from "../rfq/rfq-store.ts";
import type { Pool, PooledClient, QueryResult } from "../lib/db.ts";

// --- In-memory store tests ---

interface TestRecord {
  id: string;
  state: string;
  value: number;
}

test("in-memory store: set and get", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  await store.set("r1", { id: "r1", state: "open", value: 42 });
  assertEquals(await store.get("r1"), { id: "r1", state: "open", value: 42 });
});

test("in-memory store: get unknown key returns undefined", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  assertEquals(await store.get("missing"), undefined);
});

test("in-memory store: delete removes record", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  await store.set("r1", { id: "r1", state: "open", value: 1 });
  await store.delete("r1");
  assertEquals(await store.get("r1"), undefined);
});

test("in-memory store: values returns all records", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  await store.set("r1", { id: "r1", state: "open", value: 1 });
  await store.set("r2", { id: "r2", state: "closed", value: 2 });
  const vals = await store.values();
  assertEquals(vals.length, 2);
});

test("in-memory store: size tracks record count", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  assertEquals(await store.size(), 0);
  await store.set("r1", { id: "r1", state: "open", value: 1 });
  assertEquals(await store.size(), 1);
  await store.delete("r1");
  assertEquals(await store.size(), 0);
});

test("in-memory store: set overwrites existing record", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  await store.set("r1", { id: "r1", state: "open", value: 1 });
  await store.set("r1", { id: "r1", state: "executed", value: 99 });
  assertEquals(await store.get("r1"), { id: "r1", state: "executed", value: 99 });
});

test("in-memory store: innerMap is accessible", async () => {
  const store = createInMemoryRfqStore<TestRecord>();
  await store.set("r1", { id: "r1", state: "open", value: 1 });
  assertEquals(store.innerMap.size, 1);
});

// --- Postgres store tests (mock pool) ---

function makeQueryClient(responses: QueryResult<Record<string, unknown>>[]): PooledClient {
  let idx = 0;
  return {
    async queryArray() {
      return { rows: [], rowCount: 0 };
    },
    async queryObject<Row = Record<string, unknown>>(): Promise<QueryResult<Row>> {
      return (responses[idx++] ?? { rows: [], rowCount: 0 }) as QueryResult<Row>;
    },
    release() {},
  };
}

function makePool(client: PooledClient): Pool {
  return {
    async connect() {
      return client;
    },
    end() {
      return Promise.resolve();
    },
  } as unknown as Pool;
}

test("pg store: get returns undefined when no rows", async () => {
  const store = createPgRfqStore<TestRecord>(
    makePool(makeQueryClient([{ rows: [], rowCount: 0 }])),
    "rfq.rfq_records",
  );
  assertEquals(await store.get("r1"), undefined);
});

test("pg store: get returns data field from row", async () => {
  const record: TestRecord = { id: "r1", state: "open", value: 42 };
  const client = makeQueryClient([{ rows: [{ data: record }], rowCount: 1 }]);
  const store = createPgRfqStore<TestRecord>(makePool(client), "rfq.rfq_records");
  assertEquals(await store.get("r1"), record);
});

test("pg store: size returns parsed count", async () => {
  const client = makeQueryClient([{ rows: [{ count: "7" }], rowCount: 1 }]);
  const store = createPgRfqStore<TestRecord>(makePool(client), "rfq.rfq_records");
  assertEquals(await store.size(), 7);
});

test("pg store: values returns mapped data fields", async () => {
  const r1: TestRecord = { id: "r1", state: "open", value: 1 };
  const r2: TestRecord = { id: "r2", state: "closed", value: 2 };
  const client = makeQueryClient([{ rows: [{ data: r1 }, { data: r2 }], rowCount: 2 }]);
  const store = createPgRfqStore<TestRecord>(makePool(client), "rfq.rfq_records");
  assertEquals(await store.values(), [r1, r2]);
});
