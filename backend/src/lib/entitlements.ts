// Row-level entitlements (ADR 0022): one rule decides who sees a row, here and in SQL.
// Masks are BigInt: `&` on plain numbers truncates to 32 bits and would drop groups.

export type Mask = bigint;

export interface Viewer {
  id: string;
  role: string;
  mask: Mask;
}

export interface EntitledRow {
  userId?: string | null;
  visibleTo: Mask;
  requires: Mask;
}

const MAX_MASK = (1n << 63n) - 1n;
const SEES_ALL = new Set(["admin", "compliance"]);
const SEES_GROUPS = new Set(["desk-head", "risk-manager"]);

const inRange = (mask: Mask): Mask => (mask >= 0n && mask <= MAX_MASK ? mask : 0n);

const CONVERT: Record<string, (value: never) => Mask | null> = {
  bigint: (value: bigint) => value,
  number: (value: number) => (Number.isSafeInteger(value) ? BigInt(value) : null),
  string: (value: string) => (/^\d+$/.test(value) ? BigInt(value) : null),
};

const toBigInt = (value: unknown): Mask | null => CONVERT[typeof value]?.(value as never) ?? null;

/** A mask from a bigint, a safe integer or a decimal string; anything else is no groups. */
export const parseMask = (value: unknown): Mask => inRange(toBigInt(value) ?? 0n);

/** Masks travel as decimal strings: JSON has no BigInt. */
export const formatMask = (mask: Mask): string => mask.toString();

/** Desk group bits, as seeded by migration 0046. Bits are never reused, so these are fixed. */
export const DESK_BITS: Readonly<Record<string, number>> = {
  equity: 0,
  derivatives: 1,
  fi: 2,
  fx: 3,
  commodities: 4,
  rfq: 5,
};

/** The visibility mask for a row on this desk; a missing or unknown desk counts as equity. */
export const deskMask = (desk?: string | null): Mask =>
  1n << BigInt(DESK_BITS[desk ?? ""] ?? DESK_BITS.equity);

/** The mask with exactly these group bits set. */
export const maskOf = (bits: readonly number[]): Mask =>
  bits.reduce((mask, bit) => mask | (1n << BigInt(bit)), 0n);

const holdsAll = (mask: Mask, required: Mask): boolean => (mask & required) === required;

const ownsOrSeesAll = (row: EntitledRow, viewer: Viewer): boolean =>
  row.userId === viewer.id || SEES_ALL.has(viewer.role);

const sharesGroup = (row: EntitledRow, viewer: Viewer): boolean =>
  SEES_GROUPS.has(viewer.role) &&
  (row.visibleTo & viewer.mask) !== 0n &&
  holdsAll(viewer.mask, row.requires);

/** Owner, admin and compliance see a row; desk heads and risk managers see it by group. */
export const canSee = (row: EntitledRow, viewer: Viewer): boolean =>
  ownsOrSeesAll(row, viewer) || sharesGroup(row, viewer);

/**
 * The same rule as a SQL condition on `user_id`, `visible_to` and `requires`, with its
 * parameters numbered from `firstParam`. Masks are passed as decimal strings.
 */
export function visibilitySql(
  viewer: Viewer,
  firstParam: number
): { clause: string; values: string[] } {
  if (SEES_ALL.has(viewer.role)) return { clause: "TRUE", values: [] };
  const id = `$${firstParam}`;
  if (!SEES_GROUPS.has(viewer.role)) return { clause: `user_id = ${id}`, values: [viewer.id] };
  const mask = `$${firstParam + 1}::bigint`;
  return {
    clause: `(user_id = ${id} OR ((visible_to & ${mask}) <> 0 AND (requires & ${mask}) = requires))`,
    values: [viewer.id, formatMask(viewer.mask)],
  };
}

/** Headers the gateway sets on internal calls so a service can apply `canSee`. */
export const VIEWER_HEADERS = {
  id: "x-veta-viewer-id",
  role: "x-veta-viewer-role",
  mask: "x-veta-viewer-mask",
} as const;

export const viewerHeaders = (viewer: Viewer): Record<string, string> => ({
  [VIEWER_HEADERS.id]: viewer.id,
  [VIEWER_HEADERS.role]: viewer.role,
  [VIEWER_HEADERS.mask]: formatMask(viewer.mask),
});

/** The viewer the gateway named, or null for an internal caller that named none. */
export function viewerFromHeaders(headers: Headers): Viewer | null {
  const id = headers.get(VIEWER_HEADERS.id);
  const role = headers.get(VIEWER_HEADERS.role);
  if (!id || !role) return null;
  return { id, role, mask: parseMask(headers.get(VIEWER_HEADERS.mask)) };
}
