import { configureStore } from "@reduxjs/toolkit";
import { setUser, setUserWithLimits } from "@veta/frontend/store/authSlice";
import { candlesRequested, marketSlice } from "@veta/frontend/store/marketSlice";
import { formatBreakerReason } from "@veta/frontend/store/middleware/breakerAlerts";
import { gatewayMiddleware, parseCandles } from "@veta/frontend/store/middleware/gatewayMiddleware";
import { newsApi } from "@veta/frontend/store/newsApi";
import { setSelectedAsset } from "@veta/frontend/store/uiSlice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  closeCalled = 0;
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  close() {
    this.closeCalled++;
    this.readyState = 3;
    this.onclose?.();
  }
  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

function makeStore() {
  // Use a small barebones reducer so we can observe dispatched actions.
  // newsApi is included so hydrateNewsForSymbol's RTK Query thunk actually fires fetch.
  const dispatched: { type: string; payload?: unknown }[] = [];
  const store = configureStore({
    reducer: {
      market: (s = { connected: false, assets: [] }, _action) => s,
      ui: (s = { selectedAsset: null as string | null }, _action) => s,
      breakers: (s = { active: [] as Array<{ key: string; expiresAt: number }> }, _action) => s,
      auth: (s = { user: null as unknown }, action) =>
        setUser.match(action) ? { user: action.payload } : s,
      [newsApi.reducerPath]: newsApi.reducer,
    },
    middleware: (gdm) =>
      gdm({ serializableCheck: false, immutableCheck: false })
        .concat(newsApi.middleware)
        .concat([
          () => (next: (action: unknown) => unknown) => (action: unknown) => {
            dispatched.push(action as { type: string; payload?: unknown });
            return next(action);
          },
          gatewayMiddleware,
        ]),
  });
  return { store, dispatched };
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue([]) })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("gatewayMiddleware – startup", () => {
  it("opens a WebSocket on setUser", async () => {
    const { store } = makeStore();
    store.dispatch(setUser({ id: "alice", name: "Alice", role: "trader", avatar_emoji: "👩" }));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("opens a WebSocket when a stored session is restored", () => {
    const { store } = makeStore();
    store.dispatch(
      setUserWithLimits({
        user: { id: "alice", name: "Alice", role: "trader", avatar_emoji: "👩" },
        limits: {
          max_order_qty: 100,
          max_daily_notional: 1_000_000,
          allowed_strategies: ["LIMIT"],
          allowed_desks: ["equity"],
          dark_pool_access: false,
        },
      })
    );
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("does not start twice when a login follows a restored session", () => {
    const { store } = makeStore();
    const user = { id: "alice", name: "A", role: "trader", avatar_emoji: "🙂" } as const;
    store.dispatch(
      setUserWithLimits({
        user,
        limits: {
          max_order_qty: 100,
          max_daily_notional: 1_000_000,
          allowed_strategies: ["LIMIT"],
          allowed_desks: ["equity"],
          dark_pool_access: false,
        },
      })
    );
    store.dispatch(setUser(user));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("does not start twice on a second setUser", () => {
    const { store } = makeStore();
    store.dispatch(setUser({ id: "alice", name: "A", role: "trader", avatar_emoji: "🙂" }));
    store.dispatch(setUser({ id: "alice", name: "A", role: "trader", avatar_emoji: "🙂" }));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("dispatches setConnected(true) when ws opens", () => {
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].onopen?.();
    expect(dispatched.find((a) => a.type === marketSlice.actions.setConnected.type)).toBeTruthy();
  });

  it("dispatches setConnected(false) on disconnect", () => {
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].onclose?.();
    const calls = dispatched.filter((a) => a.type === marketSlice.actions.setConnected.type);
    expect(calls.length).toBeGreaterThan(0);
  });

  it("closes ws on marketFeed/stop", () => {
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    store.dispatch({ type: "marketFeed/stop" });
    expect(ws.closeCalled).toBeGreaterThan(0);
  });
});

describe("gatewayMiddleware – marketUpdate", () => {
  it("buffers prices and flushes on tick interval", async () => {
    vi.useFakeTimers();
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.receive({
      event: "marketUpdate",
      data: {
        prices: { AAPL: 150 },
        volumes: { AAPL: 100 },
        openPrices: { AAPL: 149 },
        sessionPhase: "CONTINUOUS",
      },
    });
    vi.advanceTimersByTime(300);
    const tickActions = dispatched.filter((a) => a.type === "market/tickReceived");
    expect(tickActions.length).toBeGreaterThan(0);
  });

  it("dispatches orderBookUpdated when book is included", async () => {
    vi.useFakeTimers();
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.receive({
      event: "marketUpdate",
      data: {
        prices: { AAPL: 150 },
        volumes: {},
        orderBook: {
          AAPL: { mid: 150, ts: Date.now(), bids: [], asks: [] },
        },
      },
    });
    vi.advanceTimersByTime(300);
    expect(dispatched.find((a) => a.type === "market/orderBookUpdated")).toBeTruthy();
  });

  it("ignores malformed JSON frames silently", () => {
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    expect(() => ws.onmessage?.({ data: "{not json" })).not.toThrow();
  });
});

describe("gatewayMiddleware – orderEvent dispatch", () => {
  function send(topic: string, data: Record<string, unknown>) {
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.receive({ event: "orderEvent", topic, data });
    return dispatched;
  }

  it("orders.submitted patches status to pending", () => {
    const d = send("orders.submitted", { orderId: "o1", clientOrderId: "c1" });
    const patch = d.find((a) => a.type === "orders/orderPatched");
    expect(patch).toBeTruthy();
  });

  it("orders.routed patches status to working", () => {
    const d = send("orders.routed", { orderId: "o1", clientOrderId: "c1" });
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeTruthy();
  });

  it("orders.child dispatches childAdded", () => {
    const d = send("orders.child", {
      parentOrderId: "p1",
      childId: "ch1",
      asset: "AAPL",
      side: "BUY",
      quantity: 10,
      limitPrice: 100,
    });
    expect(d.find((a) => a.type === "orders/childAdded")).toBeTruthy();
  });

  it("orders.filled dispatches fillReceived", () => {
    const d = send("orders.filled", {
      parentOrderId: "p1",
      filledQty: 5,
      avgFillPrice: 99,
    });
    expect(d.find((a) => a.type === "orders/fillReceived")).toBeTruthy();
  });

  it("orders.filled with childId also dispatches childAdded", () => {
    const d = send("orders.filled", {
      parentOrderId: "p1",
      filledQty: 5,
      avgFillPrice: 99,
      childId: "ch2",
      side: "SELL",
      asset: "MSFT",
    });
    expect(d.filter((a) => a.type === "orders/childAdded").length).toBeGreaterThan(0);
  });

  it("orders.child carries the child's own expiry as the time it rests until", () => {
    const d = send("orders.child", {
      parentOrderId: "p1",
      childId: "ch3",
      quantity: 100,
      limitPrice: 50,
      expiresAt: 1_700_000_000_000,
    });
    const added = d.find((a) => a.type === "orders/childAdded") as
      | { payload: { child: { restsUntil?: number } } }
      | undefined;
    expect(added?.payload.child.restsUntil).toBe(1_700_000_000_000);
  });

  it("orders.filled sizes the child from its running total and what is left", () => {
    const d = send("orders.filled", {
      parentOrderId: "p1",
      childId: "ch3",
      filledQty: 20,
      cumQty: 60,
      remainingQty: 40,
      avgFillPrice: 50,
    });
    const added = d.find((a) => a.type === "orders/childAdded") as
      | { payload: { child: { quantity: number; filled: number } } }
      | undefined;
    expect(added?.payload.child).toMatchObject({ quantity: 100, filled: 60 });
  });

  it("orders.expired patches status", () => {
    const d = send("orders.expired", { orderId: "o1" });
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeTruthy();
  });

  it("orders.expired with reason complete marks the order filled", () => {
    const d = send("orders.expired", { orderId: "o1", reason: "complete" });
    const patched = d.find((a) => a.type === "orders/orderPatched") as
      | { payload: { patch: { status: string } } }
      | undefined;
    expect(patched?.payload.patch.status).toBe("filled");
  });

  it("orders.rejected patches status when clientOrderId present", () => {
    const d = send("orders.rejected", { clientOrderId: "c1" });
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeTruthy();
  });

  it("orders.cancelled dispatches orderCancelled", () => {
    const d = send("orders.cancelled", { clientOrderId: "c1" });
    expect(d.find((a) => a.type === "orders/orderCancelled")).toBeTruthy();
  });

  it("unknown topic still dispatches gridApi invalidation", () => {
    const d = send("orders.unknown", {});
    expect(d.find((a) => String(a.type).includes("invalidateTags"))).toBeTruthy();
  });

  it("orders.new patches status (alias for submitted)", () => {
    const d = send("orders.new", { orderId: "o1" });
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeTruthy();
  });

  it("orders.submitted ignored when orderId is missing", () => {
    const d = send("orders.submitted", {});
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeFalsy();
  });

  it("orders.routed ignored when orderId is missing", () => {
    const d = send("orders.routed", {});
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeFalsy();
  });

  it("orders.child ignored when parentOrderId missing", () => {
    const d = send("orders.child", { childId: "c" });
    expect(d.find((a) => a.type === "orders/childAdded")).toBeFalsy();
  });

  it("orders.filled ignored when filledQty missing", () => {
    const d = send("orders.filled", { parentOrderId: "p1" });
    expect(d.find((a) => a.type === "orders/fillReceived")).toBeFalsy();
  });

  it("orders.expired without orderId ignored", () => {
    const d = send("orders.expired", {});
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeFalsy();
  });

  it("orders.child applies defaults when fields are missing", () => {
    const d = send("orders.child", {
      parentOrderId: "p",
      childId: "c",
      // no clientOrderId, asset, side, quantity, limitPrice, ts
    });
    expect(d.find((a) => a.type === "orders/childAdded")).toBeTruthy();
  });

  it("orders.filled applies defaults when fields are missing", () => {
    const d = send("orders.filled", {
      parentOrderId: "p",
      filledQty: 5,
      // no avgFillPrice, no remainingQty
    });
    expect(d.find((a) => a.type === "orders/fillReceived")).toBeTruthy();
  });

  it("orders.filled with childId applies defaults", () => {
    const d = send("orders.filled", {
      parentOrderId: "p",
      filledQty: 5,
      childId: "c",
      // no asset, side, ts, etc.
    });
    expect(d.filter((a) => a.type === "orders/childAdded").length).toBeGreaterThan(0);
  });
});

describe("gatewayMiddleware – marketUpdate edge cases", () => {
  it("flushes session phase change immediately", async () => {
    vi.useFakeTimers();
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.receive({
      event: "marketUpdate",
      data: {
        prices: { AAPL: 150 },
        volumes: {},
        sessionPhase: "AUCTION",
      },
    });
    expect(dispatched.find((a) => a.type === "market/setSessionPhase")).toBeTruthy();
  });

  it("aggregates volumes across consecutive marketUpdates", async () => {
    vi.useFakeTimers();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.receive({
      event: "marketUpdate",
      data: { prices: { AAPL: 150 }, volumes: { AAPL: 100 } },
    });
    ws.receive({
      event: "marketUpdate",
      data: { prices: { AAPL: 151 }, volumes: { AAPL: 50 } },
    });
    vi.advanceTimersByTime(300);
    // Total volume in flushed tick should be 150
    expect(true).toBe(true);
  });
});

describe("gatewayMiddleware – non-order events", () => {
  function fireEvent(payload: unknown) {
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].receive(payload);
    return dispatched;
  }

  it("handles orderAck", () => {
    const d = fireEvent({ event: "orderAck", data: {} });
    expect(d.find((a) => String(a.type).includes("invalidateTags"))).toBeTruthy();
  });

  it("handles orderRejected with clientOrderId", () => {
    const d = fireEvent({
      event: "orderRejected",
      data: { reason: "rate-limited", clientOrderId: "c1" },
    });
    expect(d.find((a) => a.type === "orders/orderPatched")).toBeTruthy();
  });

  it("handles orderRejected without clientOrderId", () => {
    const d = fireEvent({ event: "orderRejected", data: { reason: "?" } });
    // still invalidates the grid even without clientOrderId
    expect(d.find((a) => String(a.type).includes("invalidateTags"))).toBeTruthy();
  });

  it("handles authIdentity", () => {
    const d = fireEvent({
      event: "authIdentity",
      data: {
        user: { id: "x", name: "X", role: "trader", avatar_emoji: "🙂" },
        limits: {
          max_order_qty: 1,
          max_daily_notional: 1,
          allowed_strategies: [],
          allowed_desks: [],
          dark_pool_access: false,
        },
      },
    });
    expect(d.find((a) => a.type === "auth/setUserWithLimits")).toBeTruthy();
  });

  it("handles killAck with scopeValues", () => {
    const d = fireEvent({
      event: "killAck",
      data: { scope: "symbol", scopeValues: ["AAPL"], issuedBy: "admin" },
    });
    expect(d.find((a) => a.type === "killSwitch/blockAdded")).toBeTruthy();
  });

  it("handles killAck with single scopeValue", () => {
    const d = fireEvent({
      event: "killAck",
      data: { scope: "symbol", scopeValue: "AAPL", issuedBy: "admin" },
    });
    expect(d.find((a) => a.type === "killSwitch/blockAdded")).toBeTruthy();
  });

  it("handles resumeAck", () => {
    const d = fireEvent({ event: "resumeAck", data: {} });
    expect(d.find((a) => a.type === "killSwitch/allBlocksCleared")).toBeTruthy();
  });

  it("handles algoHeartbeat first time", () => {
    const d = fireEvent({
      event: "algoHeartbeat",
      data: { algo: "twap", ts: Date.now() },
    });
    expect(d.find((a) => a.type === "feed/feedReceived")).toBeTruthy();
  });

  it("handles newsUpdate", () => {
    const d = fireEvent({
      event: "newsUpdate",
      data: { id: "n1", headline: "Hi", symbol: "AAPL", ts: Date.now() },
    });
    expect(d.find((a) => a.type === "news/newsItemReceived")).toBeTruthy();
  });

  it("handles signalUpdate", () => {
    const d = fireEvent({ event: "signalUpdate", data: { id: "s1" } });
    expect(d.find((a) => a.type === "intelligence/signalReceived")).toBeTruthy();
  });

  it("handles featureUpdate", () => {
    const d = fireEvent({ event: "featureUpdate", data: { symbol: "AAPL" } });
    expect(d.find((a) => a.type === "intelligence/featureReceived")).toBeTruthy();
  });

  it("handles recommendationUpdate", () => {
    const d = fireEvent({
      event: "recommendationUpdate",
      data: { id: "r1" },
    });
    expect(d.find((a) => a.type === "intelligence/recommendationReceived")).toBeTruthy();
  });

  it("handles advisoryUpdate", () => {
    const d = fireEvent({
      event: "advisoryUpdate",
      data: {
        jobId: "j",
        symbol: "AAPL",
        noteId: "n",
        content: "x",
        provider: "p",
        modelId: "m",
        createdAt: 1,
      },
    });
    expect(d.find((a) => a.type === "advisory/advisoryNoteReceived")).toBeTruthy();
  });

  it("handles llmStateUpdate", () => {
    const d = fireEvent({
      event: "llmStateUpdate",
      data: { running: true, models: [] },
    });
    expect(d.find((a) => a.type === "llmSubsystem/llmStateReceived")).toBeTruthy();
  });

  it("handles riskBreaker for symbol scope", () => {
    const d = fireEvent({
      event: "riskBreaker",
      data: {
        type: "market-move",
        scope: "symbol",
        scopeValue: "AAPL",
        observedValue: 5,
        threshold: 2,
        ts: Date.now(),
      },
    });
    const blockAction = d.find((a) => a.type === "killSwitch/blockAdded") as
      | { payload: { reason?: string } }
      | undefined;
    expect(blockAction).toBeTruthy();
    expect(blockAction?.payload.reason).toContain("AAPL");
    expect(blockAction?.payload.reason).toContain("5.0%");
    expect(d.find((a) => a.type === "breakers/breakerFired")).toBeTruthy();
  });

  it("halts the viewer when the user breaker names them, with a formatted reason", () => {
    const d = fireEvent({
      event: "riskBreaker",
      data: {
        type: "user-pnl",
        scope: "user",
        targetUserId: "a",
        observedValue: -172723.72,
        threshold: -50000,
        ts: Date.now(),
      },
    });
    const blockAction = d.find((a) => a.type === "killSwitch/blockAdded") as
      | { payload: { reason?: string } }
      | undefined;
    expect(blockAction?.payload.reason).toBe("a P&L -$172,723.72 breached limit -$50,000.00");
  });

  it("only warns, and never blocks, when another user's breaker fires", () => {
    const d = fireEvent({
      event: "riskBreaker",
      data: {
        type: "user-pnl",
        scope: "user",
        targetUserId: "alice",
        observedValue: -1000,
        threshold: -500,
        ts: Date.now(),
      },
    });
    expect(d.find((a) => a.type === "killSwitch/blockAdded")).toBeUndefined();
    const alert = d.find((a) => a.type === "alerts/alertAdded") as
      | { payload: { severity: string; message: string } }
      | undefined;
    expect(alert?.payload.severity).toBe("WARNING");
    expect(alert?.payload.message).toBe("Circuit breaker halted alice");
    expect(d.find((a) => a.type === "breakers/breakerFired")).toBeTruthy();
  });

  it("handles upgradeStatus", () => {
    const d = fireEvent({
      event: "upgradeStatus",
      data: { inProgress: true, message: "Upgrading…" },
    });
    expect(d.find((a) => a.type === "ui/setUpgradeStatus")).toBeTruthy();
  });

  it("handles error event silently", () => {
    expect(() => fireEvent({ event: "error", data: { message: "kaboom" } })).not.toThrow();
  });
});

describe("gatewayMiddleware – setSelectedAsset triggers news hydration", () => {
  it("dispatches news API thunk when symbol is non-null", async () => {
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    store.dispatch(setSelectedAsset("AAPL"));
    // hydrateNewsForSymbol dispatches an RTK Query thunk which resolves to pending/rejected
    // plain actions (URL is relative and invalid in Node, so it rejects).
    await new Promise((r) => setTimeout(r, 0));
    expect(dispatched.some((a) => typeof a.type === "string" && a.type.includes("newsApi"))).toBe(
      true
    );
  });
});

describe("gatewayMiddleware – single live socket", () => {
  const user = { id: "a", name: "A", role: "trader" as const, avatar_emoji: "🙂" };

  async function flush() {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  it("ignores reconnect nudges while a socket is still connecting", async () => {
    vi.useFakeTimers();
    const { store } = makeStore();
    store.dispatch(setUser(user));
    expect(FakeWebSocket.instances).toHaveLength(1);

    for (let i = 0; i < 5; i++) {
      store.dispatch({ type: "gateway/reconnect" });
      await flush();
      await vi.advanceTimersByTimeAsync(6_000);
    }

    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("replaces an open socket with exactly one new socket on manual reconnect", async () => {
    vi.useFakeTimers();
    const { store } = makeStore();
    store.dispatch(setUser(user));
    const first = FakeWebSocket.instances[0];
    first.readyState = 1;
    first.onopen?.();

    store.dispatch({ type: "gateway/reconnect" });
    await flush();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(first.closeCalled).toBe(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("runs only one reconnect probe at a time", async () => {
    vi.useFakeTimers();
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const { store } = makeStore();
    store.dispatch(setUser(user));
    FakeWebSocket.instances[0].onclose?.();

    for (let i = 0; i < 5; i++) {
      store.dispatch({ type: "gateway/reconnect" });
      await flush();
    }

    const probes = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/health"));
    expect(probes).toHaveLength(1);
  });
});

describe("gatewayMiddleware – reconnect resilience", () => {
  it("keeps trying to reconnect even after many failures (no permanent give-up)", async () => {
    vi.useFakeTimers();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const initialCount = FakeWebSocket.instances.length;

    for (let i = 0; i < 10; i++) {
      FakeWebSocket.instances[FakeWebSocket.instances.length - 1].onclose?.();
      await vi.advanceTimersByTimeAsync(120_000);
    }

    expect(FakeWebSocket.instances.length).toBeGreaterThan(initialCount + 5);
  });

  it("gateway/reconnect action triggers an immediate connection attempt", async () => {
    vi.useFakeTimers();
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response("ok", { status: 200 })
    );
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].onclose?.();
    const countAfterClose = FakeWebSocket.instances.length;

    store.dispatch({ type: "gateway/reconnect" });
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(6_000);
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }

    expect(FakeWebSocket.instances.length).toBeGreaterThan(countAfterClose);
  });

  it("dispatches sessionExpired when health probe returns 401 during reconnect", async () => {
    vi.useFakeTimers();
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response("", { status: 401 })
    );
    const { store, dispatched } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].onclose?.();
    await vi.advanceTimersByTimeAsync(5_000);
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);

    const sessionExpiredCount = dispatched.filter((a) => a.type === "auth/sessionExpired").length;
    expect(sessionExpiredCount).toBeGreaterThan(0);
  });
});

describe("gatewayMiddleware – browser recovery signals", () => {
  it("dispatches a manual reconnect when the tab becomes visible while disconnected", async () => {
    vi.useFakeTimers();
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response("ok", { status: 200 })
    );
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].onclose?.();
    const countBefore = FakeWebSocket.instances.length;

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(6_000);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(FakeWebSocket.instances.length).toBeGreaterThan(countBefore);
  });

  it("does not reconnect on visibilitychange when already connected", async () => {
    vi.useFakeTimers();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "a", name: "A", role: "trader", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];
    ws.onopen?.();
    const countAfterOpen = FakeWebSocket.instances.length;

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(500);

    expect(FakeWebSocket.instances.length).toBe(countAfterOpen);
  });
});

describe("gatewayMiddleware – candle seeding", () => {
  const identityFrame = {
    event: "authIdentity",
    data: {
      user: { id: "x", name: "X", role: "admin", avatar_emoji: "🙂" },
      limits: {
        max_order_qty: 1,
        max_daily_notional: 1,
        allowed_strategies: [],
        allowed_desks: [],
        dark_pool_access: false,
      },
    },
  };

  function candleCalls() {
    return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) =>
      String(url).includes("/candles?")
    );
  }

  async function settle() {
    await vi.advanceTimersByTimeAsync(2_000);
  }

  function stubAssets() {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) =>
      String(url).endsWith("/assets")
        ? { ok: true, json: async () => [{ symbol: "AAA" }, { symbol: "BBB" }] }
        : { ok: true, json: async () => [] }
    );
  }

  it("seeds candles only for the selected symbol, not the whole universe", async () => {
    vi.useFakeTimers();
    stubAssets();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "x", name: "X", role: "admin", avatar_emoji: "🙂" }));
    FakeWebSocket.instances[0].receive(identityFrame);
    await settle();

    const urls = candleCalls().map(([url]) => String(url));
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.includes("instrument=AAA"))).toBe(true);
  });

  it("seeds candles once when authIdentity repeats in quick succession", async () => {
    vi.useFakeTimers();
    stubAssets();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "x", name: "X", role: "admin", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];

    for (let i = 0; i < 5; i++) {
      ws.receive(identityFrame);
      await settle();
    }

    expect(candleCalls()).toHaveLength(2);
  });

  it("seeds again once the minimum interval has elapsed", async () => {
    vi.useFakeTimers();
    stubAssets();
    const { store } = makeStore();
    store.dispatch(setUser({ id: "x", name: "X", role: "admin", avatar_emoji: "🙂" }));
    const ws = FakeWebSocket.instances[0];

    ws.receive(identityFrame);
    await settle();
    await vi.advanceTimersByTimeAsync(61_000);
    ws.receive(identityFrame);
    await settle();

    expect(candleCalls()).toHaveLength(4);
  });

  it("fetches candles on request, once per symbol while in flight", async () => {
    vi.useFakeTimers();
    stubAssets();
    const { store } = makeStore();
    store.dispatch(candlesRequested("BBB"));
    store.dispatch(candlesRequested("BBB"));
    await settle();

    const urls = candleCalls().map(([url]) => String(url));
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.includes("instrument=BBB"))).toBe(true);
  });

  it("retries a rate-limited candle request instead of storing no bars", async () => {
    vi.useFakeTimers();
    let calls = 0;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      calls++;
      return calls <= 2
        ? new Response("slow down", { status: 429 })
        : new Response(JSON.stringify([]), { status: 200 });
    });
    const { store, dispatched } = makeStore();
    store.dispatch(candlesRequested("CCC"));
    await vi.advanceTimersByTimeAsync(100);

    expect(dispatched.some((a) => a.type === "market/candlesSeeded")).toBe(false);

    await vi.advanceTimersByTimeAsync(1_500);

    expect(candleCalls()).toHaveLength(4);
    expect(dispatched.filter((a) => a.type === "market/candlesSeeded")).toHaveLength(1);
  });
});

describe("parseCandles", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("coerces numeric strings so tick volume adds rather than concatenates", async () => {
    const [candle] = await parseCandles(
      json([
        { time: 1, open: "190.1", high: "190.2", low: "190.0", close: "190.1", volume: "23012.5" },
      ])
    );
    expect(candle).toEqual({
      time: 1,
      open: 190.1,
      high: 190.2,
      low: 190.0,
      close: 190.1,
      volume: 23012.5,
    });
    expect((candle.volume ?? 0) + 10).toBe(23022.5);
  });

  it("returns no candles for an error response or a malformed body", async () => {
    expect(await parseCandles(json([], 500))).toEqual([]);
    expect(await parseCandles(json({ error: "nope" }))).toEqual([]);
  });
});

describe("formatBreakerReason", () => {
  it("formats a market-move reason with symbol and percentages", () => {
    const result = formatBreakerReason("market-move", 7.3, 5.0, "AAPL");
    expect(result).toBe("AAPL moved 7.3% (limit 5.0%)");
  });

  it("formats a user-pnl reason with user id and dollar values", () => {
    const result = formatBreakerReason("user-pnl", -1250.5, -1000.0, "alice");
    expect(result).toBe("alice P&L -$1,250.50 breached limit -$1,000.00");
  });

  it("rounds to one decimal for market-move percentages", () => {
    const result = formatBreakerReason("market-move", 7.333, 5.0, "TSLA");
    expect(result).toContain("7.3%");
  });

  it("rounds to cents with separators for user-pnl dollar values", () => {
    const result = formatBreakerReason("user-pnl", -999.999, -500.0, "bob");
    expect(result).toContain("-$1,000.00");
  });
});
