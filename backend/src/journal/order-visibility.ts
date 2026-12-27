import {
  type EntitledRow,
  type Viewer,
  canSee,
  deskMask,
  viewerFromHeaders,
  visibilitySql,
} from "#veta/entitlements";

type Order = Record<string, unknown>;

/** A reconstructed order's entitlement: its owner and its desk's group (ADR 0022). */
export const orderEntitlement = (order: Order): EntitledRow => ({
  userId: (order.userId as string | null | undefined) ?? null,
  visibleTo: order.desk ? deskMask(String(order.desk)) : 0n,
  requires: 0n,
});

/** Orders the viewer may see; every order for an internal caller (no viewer). */
export const visibleOrders = (orders: readonly Order[], viewer: Viewer | null): Order[] =>
  viewer ? orders.filter((order) => canSee(orderEntitlement(order), viewer)) : [...orders];

/** A SQL condition on journal.events for the viewer; TRUE for an internal caller. */
export const eventScope = (
  viewer: Viewer | null,
  firstParam: number
): { clause: string; values: string[] } =>
  viewer ? visibilitySql(viewer, firstParam) : { clause: "TRUE", values: [] };

/** The viewer's id for telemetry, or null for an internal caller. */
export const viewerIdOf = (headers: Headers): string | null =>
  viewerFromHeaders(headers)?.id ?? null;
