import type { OrderChild } from "#veta/schemas/orders";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { createRestingDesk, restDecision, restingEnabled } from "./resting-orders.ts";

const SETTINGS = { enabled: true, startedAt: 1_000 };

const child = (overrides: Partial<OrderChild> = {}): OrderChild => ({
  childId: "ord-1-market_maker-1",
  parentOrderId: "ord-1",
  algo: "MARKET_MAKER",
  asset: "AAPL",
  side: "BUY",
  quantity: 100,
  limitPrice: 100,
  expiresAt: 10_000,
  ts: 2_000,
  ...overrides,
});

test("a child rests only with a limit, its own expiry, something left and a fresh send", () => {
  assertEquals(restDecision(child(), 60, 2_000, SETTINGS), { rest: true });
  assertEquals(restDecision(child(), 60, 2_000, { ...SETTINGS, enabled: false }), {
    rest: false,
    why: "disabled",
  });
  assertEquals(restDecision(child(), 0, 2_000, SETTINGS), { rest: false, why: "nothing-left" });
  assertEquals(restDecision(child({ limitPrice: undefined }), 60, 2_000, SETTINGS), {
    rest: false,
    why: "no-limit",
  });
  assertEquals(restDecision(child({ expiresAt: undefined }), 60, 2_000, SETTINGS), {
    rest: false,
    why: "no-expiry",
  });
  assertEquals(restDecision(child({ expiresAt: 2_000 }), 60, 2_000, SETTINGS), {
    rest: false,
    why: "expired",
  });
  assertEquals(restDecision(child({ ts: 500 }), 60, 2_000, SETTINGS), {
    rest: false,
    why: "sent-before-start",
  });
});

test("resting needs done records switched on as well", () => {
  assert(restingEnabled({ EMS_RESTING_ORDERS: "true", EMS_CHILD_DONE_EVENTS: "true" }));
  assert(!restingEnabled({ EMS_RESTING_ORDERS: "true" }));
  assert(!restingEnabled({ EMS_CHILD_DONE_EVENTS: "true" }));
});

test("a resting buy fills at its limit when the market reaches it, then reports done", () => {
  const desk = createRestingDesk();
  desk.add({ child: child(), venue: "XNAS", desk: "equity" }, 40, 2_000);
  assertEquals(desk.size(), 1);

  // Mid well above the bid: not reachable, nothing happens.
  assertEquals(desk.tick({ AAPL: 101 }, { AAPL: 1_000_000 }, 3_000), []);

  // Mid at the limit with heavy volume: the remaining 60 fill at the limit price.
  const events = desk.tick({ AAPL: 100 }, { AAPL: 1_000_000 }, 3_250);
  const fills = events.filter((e) => e.kind === "fill");
  const total = fills.reduce((sum, e) => sum + (e.kind === "fill" ? e.quantity : 0), 0);
  assertEquals(total, 60);
  assert(fills.every((e) => e.kind === "fill" && e.price === 100));
  const last = events.at(-1);
  assert(last?.kind === "done" && last.reason === "filled" && last.filledQty === 100);
  assertEquals(desk.size(), 0);
});

test("a resting child expires with what it filled, and a missing price still expires it", () => {
  const desk = createRestingDesk();
  desk.add({ child: child(), venue: "XNAS", desk: "equity" }, 25, 2_000);
  desk.add(
    {
      child: child({ childId: "ord-2-c1", parentOrderId: "ord-2", asset: "MSFT" }),
      venue: "XNAS",
      desk: "equity",
    },
    0,
    2_000
  );
  const events = desk.tick({ AAPL: 105 }, {}, 10_000);
  assertEquals(
    events.map((e) => (e.kind === "done" ? [e.ctx.child.childId, e.reason, e.filledQty] : e.kind)),
    [
      ["ord-1-market_maker-1", "expired", 25],
      ["ord-2-c1", "expired", 0],
    ]
  );
  assertEquals(desk.size(), 0);
});

test("cancelling a parent removes its resting children and reports them done", () => {
  const desk = createRestingDesk();
  desk.add({ child: child(), venue: "XNAS", desk: "equity" }, 10, 2_000);
  desk.add(
    {
      child: child({ childId: "ord-2-c1", parentOrderId: "ord-2" }),
      venue: "XNAS",
      desk: "equity",
    },
    0,
    2_000
  );
  const events = desk.cancelWhere((c) => c.parentOrderId === "ord-1");
  assertEquals(events.length, 1);
  const [event] = events;
  assert(event.kind === "done" && event.reason === "parent-cancelled" && event.filledQty === 10);
  assertEquals(desk.size(), 1);
  // The cancelled child no longer fills.
  const later = desk.tick({ AAPL: 100 }, { AAPL: 1_000_000 }, 3_000);
  assert(later.every((e) => e.ctx.child.childId === "ord-2-c1"));
});

test("a child without a limit or expiry is never added", () => {
  const desk = createRestingDesk();
  desk.add({ child: child({ limitPrice: undefined }), venue: "XNAS", desk: "equity" }, 0, 2_000);
  desk.add({ child: child({ expiresAt: undefined }), venue: "XNAS", desk: "equity" }, 0, 2_000);
  assertEquals(desk.size(), 0);
});
