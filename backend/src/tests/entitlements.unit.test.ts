import { readFileSync } from "node:fs";
import {
  canSee,
  DESK_BITS,
  deskMask,
  formatMask,
  maskOf,
  parseMask,
  visibilitySql,
  type EntitledRow,
  type Viewer,
} from "#veta/entitlements";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";

const EQUITY = 0;
const FI = 2;
const WALL = 40;

const row = (over: Partial<EntitledRow> = {}): EntitledRow => ({
  userId: "owner",
  visibleTo: maskOf([EQUITY]),
  requires: 0n,
  ...over,
});

const viewer = (role: string, bits: number[], id = "someone"): Viewer => ({
  id,
  role,
  mask: maskOf(bits),
});

test("[entitlements] parseMask accepts bigint, safe integers and decimal strings", () => {
  assertEquals(parseMask(5n), 5n);
  assertEquals(parseMask(5), 5n);
  assertEquals(parseMask("1099511627776"), 1n << 40n);
  assertEquals(formatMask(1n << 62n), "4611686018427387904");
});

test("[entitlements] parseMask treats anything else as no groups", () => {
  for (const bad of [undefined, null, "", "-1", "1e3", "0x10", 1.5, -3n, 1n << 63n, {}]) {
    assertEquals(parseMask(bad), 0n, String(bad));
  }
});

test("[entitlements] masks keep bits above 32", () => {
  const mask = maskOf([1, WALL, 62]);
  assert((mask & (1n << 40n)) !== 0n);
  assertEquals(parseMask(formatMask(mask)), mask);
});

test("[entitlements] owners, admin and compliance see every row", () => {
  const walled = row({ visibleTo: maskOf([FI]), requires: maskOf([WALL]) });
  assert(canSee(walled, viewer("trader", [], "owner")));
  assert(canSee(walled, viewer("admin", [])));
  assert(canSee(walled, viewer("compliance", [])));
});

test("[entitlements] traders see only their own rows, whatever their groups", () => {
  assert(!canSee(row(), viewer("trader", [EQUITY])));
  assert(!canSee(row(), viewer("sales", [EQUITY])));
});

test("[entitlements] desk heads and risk managers see rows of a group they share", () => {
  assert(canSee(row(), viewer("desk-head", [EQUITY, FI])));
  assert(canSee(row(), viewer("risk-manager", [EQUITY])));
  assert(!canSee(row(), viewer("desk-head", [FI])));
});

test("[entitlements] a wall needs every required group", () => {
  const walled = row({ requires: maskOf([WALL, WALL + 1]) });
  assert(!canSee(walled, viewer("desk-head", [EQUITY, WALL])));
  assert(canSee(walled, viewer("desk-head", [EQUITY, WALL, WALL + 1])));
});

test("[entitlements] a row with no masks is seen by its owner, admin and compliance only", () => {
  const bare = row({ visibleTo: 0n });
  assert(!canSee(bare, viewer("desk-head", [EQUITY, FI, WALL])));
  assert(canSee(bare, viewer("compliance", [])));
});

test("[entitlements] visibilitySql matches the rule for each kind of viewer", () => {
  assertEquals(visibilitySql(viewer("admin", []), 1), { clause: "TRUE", values: [] });
  assertEquals(visibilitySql(viewer("trader", [EQUITY], "t1"), 3), {
    clause: "user_id = $3",
    values: ["t1"],
  });
  assertEquals(visibilitySql(viewer("desk-head", [EQUITY, WALL], "d1"), 2), {
    clause:
      "(user_id = $2 OR ((visible_to & $3::bigint) <> 0 AND (requires & $3::bigint) = requires))",
    values: ["d1", formatMask(maskOf([EQUITY, WALL]))],
  });
});

test("[entitlements] DESK_BITS match the groups seeded by migration 0046", () => {
  const sql = readFileSync("backend/db/migrations/0046_entitlement_groups.sql", "utf-8");
  const seeded = Object.fromEntries(
    [...sql.matchAll(/\((\d+), '([a-z]+)', 'desk'\)/g)].map(([, bit, name]) => [name, Number(bit)])
  );
  assertEquals(seeded, { ...DESK_BITS });
});

test("[entitlements] deskMask maps a desk to its bit, and anything else to equity", () => {
  assertEquals(deskMask("fi"), 1n << 2n);
  assertEquals(deskMask("commodities"), 1n << 4n);
  assertEquals(deskMask(undefined), 1n);
  assertEquals(deskMask("nonsense"), 1n);
});
