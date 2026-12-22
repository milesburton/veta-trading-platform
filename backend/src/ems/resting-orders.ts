import type { OrderChild } from "#veta/schemas/orders";
import {
  addEntry,
  advanceTick,
  createRestingBook,
  expireAll,
  type RestingBook,
} from "./resting-book.ts";

/**
 * Phase 3 of ADR 0018: the EMS keeps passive children waiting at their limit price.
 *
 * A child rests only when resting is switched on, it has a limit price and its own expiry, it
 * was sent after this EMS started (resting orders are not kept across restarts) and part of it
 * is left after the immediate match. Children without an expiry stay immediate-or-cancel, so an
 * algo opts in by setting one. The fill model is the resting book's (ADR 0018, phase 2).
 */

export interface RestingSettings {
  readonly enabled: boolean;
  /** When this EMS started; children sent before it never rest. */
  readonly startedAt: number;
}

export type RestRefusal =
  | "disabled"
  | "nothing-left"
  | "no-limit"
  | "no-expiry"
  | "expired"
  | "sent-before-start";

/** Whether the unfilled part of `child` should wait on the venue, and if not, why not. */
export function restDecision(
  child: Pick<OrderChild, "limitPrice" | "expiresAt" | "ts">,
  remainingQty: number,
  now: number,
  settings: RestingSettings
): { readonly rest: true } | { readonly rest: false; readonly why: RestRefusal } {
  if (!settings.enabled) return { rest: false, why: "disabled" };
  if (remainingQty <= 0) return { rest: false, why: "nothing-left" };
  if (child.limitPrice === undefined) return { rest: false, why: "no-limit" };
  if (child.expiresAt === undefined) return { rest: false, why: "no-expiry" };
  if (child.expiresAt <= now) return { rest: false, why: "expired" };
  if (child.ts < settings.startedAt) return { rest: false, why: "sent-before-start" };
  return { rest: true };
}

/**
 * Resting needs done records: without them an algo cannot tell a child that is still waiting
 * from one the EMS has finished with.
 */
export function restingEnabled(env: Record<string, string | undefined>): boolean {
  return env.EMS_RESTING_ORDERS === "true" && env.EMS_CHILD_DONE_EVENTS === "true";
}

/** What the EMS recorded when the child first matched, reused for its later fills. */
export interface RestingContext {
  readonly child: OrderChild;
  readonly venue: string;
  readonly desk: string;
}

export type RestingEvent =
  | {
      readonly kind: "fill";
      readonly ctx: RestingContext;
      readonly quantity: number;
      readonly price: number;
      readonly totalFilledQty: number;
      readonly remainingQty: number;
    }
  | {
      readonly kind: "done";
      readonly ctx: RestingContext;
      readonly filledQty: number;
      readonly reason: "filled" | "expired" | "parent-cancelled";
    };

export interface RestingDesk {
  /** Rests `ctx.child`, of which `filledQty` already filled in the immediate match. */
  add(ctx: RestingContext, filledQty: number, now: number): void;
  /** Advances every book one market tick: fills and expiries. */
  tick(
    prices: Readonly<Record<string, number>>,
    volumes: Readonly<Record<string, number>>,
    now: number
  ): readonly RestingEvent[];
  /** Removes the children `cancelled` matches, reporting each as done. */
  cancelWhere(cancelled: (child: OrderChild) => boolean): readonly RestingEvent[];
  size(): number;
}

/** A stable seed per asset, so fills replay the same way in tests. */
const seedFor = (asset: string): number =>
  [...asset].reduce((hash, ch) => Math.imul(hash ^ ch.charCodeAt(0), 16_777_619), 2_166_136_261);

export function createRestingDesk(): RestingDesk {
  const books = new Map<string, RestingBook>();
  const contexts = new Map<string, RestingContext>();
  const filled = new Map<string, number>();

  const done = (
    childId: string,
    filledQty: number,
    reason: "filled" | "expired" | "parent-cancelled"
  ): RestingEvent[] => {
    const ctx = contexts.get(childId);
    contexts.delete(childId);
    filled.delete(childId);
    return ctx ? [{ kind: "done", ctx, filledQty, reason }] : [];
  };

  return {
    add(ctx, filledQty, now) {
      const { child } = ctx;
      if (child.limitPrice === undefined || child.expiresAt === undefined) return;
      const book = books.get(child.asset) ?? createRestingBook(child.asset, seedFor(child.asset));
      books.set(
        child.asset,
        addEntry(book, {
          childId: child.childId,
          asset: child.asset,
          side: child.side,
          limitPrice: child.limitPrice,
          quantity: child.quantity,
          filledQty,
          expiresAt: child.expiresAt,
          addedAt: now,
        })
      );
      contexts.set(child.childId, ctx);
      filled.set(child.childId, filledQty);
    },

    tick(prices, volumes, now) {
      return [...books].flatMap(([asset, book]) => {
        if (book.entries.length === 0) return [];
        const mid = prices[asset];
        const advanced =
          mid && mid > 0
            ? advanceTick(book, mid, volumes[asset] ?? 0, now)
            : (() => {
                const swept = expireAll(book, now);
                return { book: swept.book, result: { fills: [], expired: swept.expired } };
              })();
        books.set(asset, advanced.book);
        const fills = advanced.result.fills.flatMap((fill): RestingEvent[] => {
          const ctx = contexts.get(fill.childId);
          if (!ctx || ctx.child.limitPrice === undefined) return [];
          filled.set(fill.childId, fill.totalFilledQty);
          const event: RestingEvent = {
            kind: "fill",
            ctx,
            quantity: fill.filledQty,
            price: ctx.child.limitPrice,
            totalFilledQty: fill.totalFilledQty,
            remainingQty: ctx.child.quantity - fill.totalFilledQty,
          };
          return fill.done
            ? [event, ...done(fill.childId, fill.totalFilledQty, "filled")]
            : [event];
        });
        const expired = advanced.result.expired.flatMap((e) =>
          done(e.childId, e.filledQty, "expired")
        );
        return [...fills, ...expired];
      });
    },

    cancelWhere(cancelled) {
      const ids = [...contexts.values()]
        .filter((ctx) => cancelled(ctx.child))
        .map((ctx) => ctx.child.childId);
      const removed = new Set(ids);
      for (const [asset, book] of books) {
        books.set(asset, { ...book, entries: book.entries.filter((e) => !removed.has(e.childId)) });
      }
      return ids.flatMap((id) => done(id, filled.get(id) ?? 0, "parent-cancelled"));
    },

    size: () => contexts.size,
  };
}
