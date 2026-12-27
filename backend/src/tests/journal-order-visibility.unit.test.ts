import { VIEWER_HEADERS, viewerFromHeaders, viewerHeaders } from "#veta/entitlements";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { orderEntitlement, viewerIdOf, visibleOrders } from "../journal/order-visibility.ts";

const ORDERS = [
  { id: "a", userId: "u1", desk: "fi" },
  { id: "b", userId: "u2", desk: "equity" },
  { id: "c", userId: "u3", desk: null },
];

test("[order-visibility] an order's group comes from its desk", () => {
  assertEquals(orderEntitlement(ORDERS[0]), { userId: "u1", visibleTo: 4n, requires: 0n });
  assertEquals(orderEntitlement({ id: "x" }), { userId: null, visibleTo: 0n, requires: 0n });
});

test("[order-visibility] filters by viewer, and passes everything for internal callers", () => {
  const ids = (viewer: Parameters<typeof visibleOrders>[1]) =>
    visibleOrders(ORDERS, viewer).map((o) => o.id);
  assertEquals(ids({ id: "u2", role: "trader", mask: 4n }), ["b"]);
  assertEquals(ids({ id: "u9", role: "risk-manager", mask: 5n }), ["a", "b"]);
  assertEquals(ids({ id: "u9", role: "admin", mask: 0n }), ["a", "b", "c"]);
  assertEquals(ids(null), ["a", "b", "c"]);
});

test("[entitlements] viewer headers round-trip, and a missing id or role means no viewer", () => {
  const viewer = { id: "u1", role: "desk-head", mask: 12n };
  assertEquals(viewerFromHeaders(new Headers(viewerHeaders(viewer))), viewer);
  assertEquals(viewerFromHeaders(new Headers({ [VIEWER_HEADERS.id]: "u1" })), null);
  assertEquals(
    viewerFromHeaders(
      new Headers({
        [VIEWER_HEADERS.id]: "u1",
        [VIEWER_HEADERS.role]: "trader",
        [VIEWER_HEADERS.mask]: "-1",
      })
    ),
    { id: "u1", role: "trader", mask: 0n }
  );
});

test("[order-visibility] telemetry names the viewer, or nobody for an internal caller", () => {
  assertEquals(
    viewerIdOf(new Headers(viewerHeaders({ id: "u1", role: "trader", mask: 0n }))),
    "u1"
  );
  assertEquals(viewerIdOf(new Headers()), null);
});
