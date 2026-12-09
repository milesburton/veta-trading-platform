import { vi } from "vitest";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";

const db = vi.hoisted(() => ({
  connect: vi.fn(),
}));

vi.mock("#veta/db", () => ({ riskPool: { connect: db.connect } }));

const { loadPositionSnapshot, savePositionSnapshot } = await import("./position-store.ts");

function client(rows: unknown[]) {
  return { queryObject: vi.fn(async () => ({ rows })), release: vi.fn() };
}

test("[risk/position-store] an unreadable database is reported, not treated as empty", async () => {
  db.connect.mockRejectedValueOnce(new Error("down"));
  assertEquals(await loadPositionSnapshot(), { ok: false });
});

test("[risk/position-store] an empty table loads as no snapshot", async () => {
  db.connect.mockResolvedValueOnce(client([]));
  assertEquals(await loadPositionSnapshot(), { ok: true, snapshot: null });
});

test("[risk/position-store] a stored snapshot loads", async () => {
  const snapshot = { dayKey: "2026-12-09", positions: {} };
  db.connect.mockResolvedValueOnce(client([{ snapshot }]));
  assertEquals(await loadPositionSnapshot(), { ok: true, snapshot });
});

test("[risk/position-store] a failed save reports false so the caller retries", async () => {
  db.connect.mockRejectedValueOnce(new Error("down"));
  assertEquals(await savePositionSnapshot({ dayKey: "d", positions: {} }), false);
  db.connect.mockResolvedValueOnce(client([]));
  assertEquals(await savePositionSnapshot({ dayKey: "d", positions: {} }), true);
});
