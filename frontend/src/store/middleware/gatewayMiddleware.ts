/**
 * Gateway middleware
 *
 * The GUI's single connection to the backend. Replaces:
 *   - marketFeedMiddleware (direct market-sim WebSocket)
 *   - fixMiddleware (direct FIX gateway WebSocket)
 *   - direct HTTP calls to algo/ems/journal services
 *
 * One WebSocket to the gateway service; the gateway fans out all events.
 *
 * Inbound (gateway → GUI) event types:
 *   marketUpdate   → market tick data (prices, volumes, orderBook)
 *   orderEvent     → order lifecycle (submitted, routed, child, filled, expired, rejected)
 *   algoHeartbeat  → algo engine status
 *   orderAck       → gateway confirmed order was published to bus
 *   error          → gateway-level error
 *
 * Outbound (GUI → gateway):
 *   { type: "submitOrder", payload: Trade }
 */

import type { Middleware, UnknownAction } from "@reduxjs/toolkit";
import { advisoryNoteReceived } from "@veta/frontend/store/advisorySlice.ts";
import type { AuthUser, TradingLimits } from "@veta/frontend/store/authSlice.ts";
import { sessionExpired, setUser, setUserWithLimits } from "@veta/frontend/store/authSlice.ts";
import { breakerExpired, breakerFired } from "@veta/frontend/store/breakersSlice.ts";
import { feedReceived } from "@veta/frontend/store/feedSlice.ts";
import { gatewayApi } from "@veta/frontend/store/gatewayApi.ts";
import { gridApi } from "@veta/frontend/store/gridApi.ts";
import { loadGridPrefs } from "@veta/frontend/store/gridPrefsSlice.ts";
import {
  type FeatureVector,
  featureReceived,
  recommendationReceived,
  type Signal,
  signalReceived,
  type TradeRecommendation,
} from "@veta/frontend/store/intelligenceSlice.ts";
import type { KillBlock } from "@veta/frontend/store/killSwitchSlice.ts";
import { allBlocksCleared, blockAdded } from "@veta/frontend/store/killSwitchSlice.ts";
import {
  type LlmSubsystemStatus,
  llmStateReceived,
} from "@veta/frontend/store/llmSubsystemSlice.ts";
import {
  candlesRequested,
  candlesSeeded,
  connectionFailed,
  connectionRecovered,
  type MarketPhase,
  marketSlice,
  orderBookUpdated,
  setSessionPhase,
} from "@veta/frontend/store/marketSlice.ts";
import { newsApi } from "@veta/frontend/store/newsApi.ts";
import type { NewsItem } from "@veta/frontend/store/newsSlice.ts";
import { newsBatchReceived, newsItemReceived } from "@veta/frontend/store/newsSlice.ts";
import { reportError } from "@veta/frontend/store/observabilitySlice.ts";
import {
  childAdded,
  fillReceived,
  orderCancelled,
  orderPatched,
  setGatewayWs,
} from "@veta/frontend/store/ordersSlice.ts";
import { isSafeKey } from "@veta/frontend/store/safeKey.ts";
import { loadUiPrefs, setSelectedAsset, setUpgradeStatus } from "@veta/frontend/store/uiSlice.ts";
import type { AssetDef, OhlcCandle, OrderBookSnapshot, OrderSide } from "@veta/frontend/types.ts";
import { z } from "zod";
import { type BreakerEvent, breakerActions } from "./breakerAlerts.ts";

const _origin = typeof window !== "undefined" ? globalThis.location.origin : "";
const _wsOrigin = _origin.replace(/^http/, "ws");

const GATEWAY_WS_URL = import.meta.env.VITE_GATEWAY_WS_URL ?? `${_wsOrigin}/ws/gateway`;
const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL ?? `${_origin}/api/gateway`;

const UI_TICK_INTERVAL_MS = 250;
const RECONNECT_DELAY_INITIAL_MS = 2_000;
const RECONNECT_DELAY_MAX_MS = 15_000;
const RECONNECT_DELAY_AFTER_GIVE_UP_MS = 20_000;
const SHOW_BANNER_AFTER_FAILURES = 3;
const CANDLE_SEED_MIN_INTERVAL_MS = 60_000;
/** Backoff after a rate-limited (429) candle request; then give up until asked again. */
const CANDLE_RETRY_DELAYS_MS = [1_000, 3_000, 8_000];

const OrderRejectedSchema = z.object({
  reason: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[\x20-\x7e]+$/)
    .optional(),
  clientOrderId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[\w.:-]+$/)
    .optional(),
});

const CandlesSchema = z.array(
  z.object({
    time: z.coerce.number(),
    open: z.coerce.number(),
    high: z.coerce.number(),
    low: z.coerce.number(),
    close: z.coerce.number(),
    volume: z.coerce.number().optional(),
  })
);

export async function parseCandles(res: Response): Promise<OhlcCandle[]> {
  if (!res.ok) return [];
  const parsed = CandlesSchema.safeParse(await res.json());
  return parsed.success ? parsed.data : [];
}

const ServerErrorSchema = z.object({
  message: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[\x20-\x7e]+$/)
    .optional(),
});

interface MarketUpdateData {
  prices: Record<string, number>;
  openPrices?: Record<string, number>;
  volumes: Record<string, number>;
  orderBook?: Record<string, OrderBookSnapshot>;
  sessionPhase?: string;
}

interface OrderEventData {
  childId?: string;
  parentOrderId?: string;
  clientOrderId?: string;
  filledQty?: number;
  /** Total filled on the child so far, this fill included. */
  cumQty?: number;
  remainingQty?: number;
  avgFillPrice?: number;
  marketImpactBps?: number;
  venue?: string;
  venueName?: string;
  counterparty?: string;
  liquidityFlag?: "MAKER" | "TAKER" | "CROSS";
  commissionUSD?: number;
  secFeeUSD?: number;
  finraTafUSD?: number;
  totalFeeUSD?: number;
  settlementDate?: string;
  orderId?: string;
  asset?: string;
  side?: OrderSide;
  quantity?: number;
  limitPrice?: number;
  expiresAt?: number;
  strategy?: string;
  algoParams?: Record<string, unknown>;
  status?: string;
  algo?: string;
  /** Set on orders.expired when the algo host ended the order itself (ADR 0021). */
  reason?: string;
  ts?: number;
}

/** A fill's running total on its child, and the child's size (filled so far plus what is left). */
function childFillQuantities(data: OrderEventData): { quantity: number; filled: number } {
  const filled = data.cumQty ?? data.filledQty ?? 0;
  return { quantity: filled + (data.remainingQty ?? 0), filled };
}

export const gatewayMiddleware: Middleware = (storeAPI) => {
  let ws: WebSocket | null = null;
  let reconnectDelay = RECONNECT_DELAY_INITIAL_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectInFlight = false;
  let consecutiveFailures = 0;
  let candleSeedInFlight: Promise<void> | null = null;
  let lastCandleSeedStartedAt = Number.NEGATIVE_INFINITY;
  const candleFetchesInFlight = new Set<string>();
  let started = false;
  let visibilityListenerInstalled = false;
  let breakerJanitorTimer: ReturnType<typeof setInterval> | null = null;

  let pendingPrices: Record<string, number> = {};
  let pendingOpenPrices: Record<string, number> = {};
  let pendingVolumes: Record<string, number> = {};
  let pendingOrderBook: Record<string, OrderBookSnapshot> | null = null;
  let hasPendingTick = false;
  let tickTimer: ReturnType<typeof setTimeout> | null = null;

  function flushTick() {
    tickTimer = null;
    if (!hasPendingTick) return;
    const knownPrices =
      (storeAPI.getState() as { market?: { prices?: Record<string, number> } }).market?.prices ??
      {};
    for (const sym of [
      ...Object.keys(pendingVolumes),
      ...Object.keys(pendingOpenPrices),
      ...Object.keys(pendingOrderBook ?? {}),
    ]) {
      if (pendingPrices[sym] === undefined && knownPrices[sym] !== undefined) {
        pendingPrices[sym] = knownPrices[sym];
      }
    }
    storeAPI.dispatch(
      marketSlice.actions.tickReceived({
        prices: pendingPrices,
        openPrices: Object.keys(pendingOpenPrices).length > 0 ? pendingOpenPrices : undefined,
        volumes: pendingVolumes,
        ts: Date.now(),
      })
    );
    if (pendingOrderBook) storeAPI.dispatch(orderBookUpdated(pendingOrderBook));
    pendingPrices = {};
    pendingOpenPrices = {};
    pendingVolumes = {};
    pendingOrderBook = null;
    hasPendingTick = false;
  }

  function handleMarketUpdate(data: MarketUpdateData) {
    hasPendingTick = true;
    if (data.prices) pendingPrices = { ...pendingPrices, ...data.prices };
    if (data.openPrices) pendingOpenPrices = { ...pendingOpenPrices, ...data.openPrices };
    for (const [sym, vol] of Object.entries(data.volumes ?? {})) {
      if (!isSafeKey(sym)) continue;
      pendingVolumes[sym] = (pendingVolumes[sym] ?? 0) + vol;
    }
    if (data.orderBook) {
      pendingOrderBook = { ...pendingOrderBook, ...data.orderBook };
    }
    if (data.sessionPhase) {
      storeAPI.dispatch(setSessionPhase(data.sessionPhase as MarketPhase));
    }
    if (!tickTimer) tickTimer = setTimeout(flushTick, UI_TICK_INTERVAL_MS);
  }

  function patchOrderStatus(
    data: OrderEventData,
    status: "pending" | "working" | "expired" | "filled"
  ) {
    if (!data.orderId) return;
    storeAPI.dispatch(orderPatched({ id: data.clientOrderId ?? data.orderId, patch: { status } }));
  }

  function dispatchChildAddedFromEvent(
    data: OrderEventData,
    opts: {
      quantity: number;
      limitPrice: number;
      status: "working" | "filled";
      filled: number;
      enrichedWithFill?: boolean;
      restsUntil?: number;
    }
  ) {
    if (!data.parentOrderId || !data.childId) return;
    const parentId = data.clientOrderId ?? data.parentOrderId;
    storeAPI.dispatch(
      childAdded({
        parentId,
        child: {
          id: data.childId,
          parentId,
          asset: data.asset ?? "",
          side: data.side ?? "BUY",
          quantity: opts.quantity,
          limitPrice: opts.limitPrice,
          status: opts.status,
          filled: opts.filled,
          submittedAt: data.ts ?? Date.now(),
          restsUntil: opts.restsUntil,
          ...(opts.enrichedWithFill
            ? {
                avgFillPrice: data.avgFillPrice,
                commissionUSD: data.commissionUSD,
                venue: data.venue as import("../../types.ts").VenueMIC | undefined,
                counterparty: data.counterparty,
                liquidityFlag: data.liquidityFlag,
                settlementDate: data.settlementDate,
              }
            : {}),
        },
      })
    );
  }

  function onOrderSubmittedOrNew(data: OrderEventData) {
    patchOrderStatus(data, "pending");
  }

  function onOrderRouted(data: OrderEventData) {
    patchOrderStatus(data, "working");
  }

  function onOrderChild(data: OrderEventData) {
    dispatchChildAddedFromEvent(data, {
      quantity: data.quantity ?? 0,
      limitPrice: data.limitPrice ?? 0,
      status: "working",
      filled: 0,
      restsUntil: data.expiresAt,
    });
  }

  function onOrderFilled(data: OrderEventData) {
    if (!data.parentOrderId || data.filledQty == null) return;
    storeAPI.dispatch(
      fillReceived({
        clOrdId: data.clientOrderId ?? data.parentOrderId,
        filledQty: data.filledQty,
        avgFillPrice: data.avgFillPrice ?? 0,
        leavesQty: data.remainingQty ?? 0,
      })
    );
    dispatchChildAddedFromEvent(data, {
      ...childFillQuantities(data),
      limitPrice: data.avgFillPrice ?? 0,
      status: "filled",
      enrichedWithFill: true,
    });
  }

  function onOrderExpired(data: OrderEventData) {
    patchOrderStatus(data, data.reason === "complete" ? "filled" : "expired");
  }

  function onOrderRejectedTopic(data: OrderEventData) {
    if (!data.clientOrderId) return;
    storeAPI.dispatch(orderPatched({ id: data.clientOrderId, patch: { status: "rejected" } }));
  }

  function onOrderCancelled(data: OrderEventData) {
    if (!data.clientOrderId) return;
    storeAPI.dispatch(orderCancelled({ clientOrderId: data.clientOrderId as string }));
  }

  const ORDER_EVENT_HANDLERS: Record<string, ((data: OrderEventData) => void) | undefined> = {
    "orders.submitted": onOrderSubmittedOrNew,
    "orders.new": onOrderSubmittedOrNew,
    "orders.routed": onOrderRouted,
    "orders.child": onOrderChild,
    "orders.filled": onOrderFilled,
    "orders.expired": onOrderExpired,
    "orders.rejected": onOrderRejectedTopic,
    "orders.cancelled": onOrderCancelled,
  };

  function handleOrderEvent(topic: string, data: OrderEventData) {
    ORDER_EVENT_HANDLERS[topic]?.(data);
    storeAPI.dispatch(gridApi.util.invalidateTags(["Grid"]));
  }

  function connect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    discardSocket();
    const socket = new WebSocket(GATEWAY_WS_URL);
    ws = socket;

    socket.onopen = () => {
      console.log("[gateway] Connected");
      reconnectDelay = 2_000;
      consecutiveFailures = 0;
      setGatewayWs(socket);
      storeAPI.dispatch(connectionRecovered());
      storeAPI.dispatch(marketSlice.actions.setConnected(true));
      fetch(`${GATEWAY_URL}/ready`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.upgradeInProgress !== undefined) {
            storeAPI.dispatch(
              setUpgradeStatus({
                inProgress: data.upgradeInProgress,
                message: data.upgradeMessage ?? null,
              })
            );
          }
        })
        .catch(() => {});
    };

    socket.onmessage = (event) => {
      handleGatewayMessage(event);
    };

    socket.onclose = (event?: CloseEvent) => {
      if (ws === socket) ws = null;
      setGatewayWs(null);
      storeAPI.dispatch(marketSlice.actions.setConnected(false));
      storeAPI.dispatch(connectionFailed());
      consecutiveFailures += 1;
      if (tickTimer) {
        clearTimeout(tickTimer);
        tickTimer = null;
      }
      const code = event?.code ?? 0;
      const reason = event?.reason ?? "";
      const nextDelay =
        consecutiveFailures >= SHOW_BANNER_AFTER_FAILURES
          ? RECONNECT_DELAY_AFTER_GIVE_UP_MS
          : Math.min(reconnectDelay * 2, RECONNECT_DELAY_MAX_MS);
      console.warn(
        `[gateway] Disconnected (attempt ${consecutiveFailures}, code=${code}), reconnecting in ${nextDelay}ms`
      );
      storeAPI.dispatch(
        reportError({
          message: `WebSocket disconnect (attempt ${consecutiveFailures})`,
          source: "gatewayMiddleware",
          severity: consecutiveFailures >= SHOW_BANNER_AFTER_FAILURES ? "error" : "warn",
          detail: { code, reason, nextDelayMs: nextDelay },
        })
      );
      reconnectDelay = nextDelay;
      reconnectTimer = setTimeout(() => {
        void scheduledReconnect();
      }, nextDelay);
    };

    socket.onerror = (event) => {
      console.warn("[gateway] WebSocket error", event);
      storeAPI.dispatch(
        reportError({
          message: "WebSocket error event",
          source: "gatewayMiddleware",
          severity: "warn",
        })
      );
      socket.close();
    };
  }

  function discardSocket() {
    const previous = ws;
    if (!previous) return;
    ws = null;
    previous.onopen = null;
    previous.onmessage = null;
    previous.onclose = null;
    previous.onerror = null;
    try {
      previous.close();
    } catch {}
  }

  function handleGatewayMessage(event: MessageEvent) {
    let msg: { event: string; topic?: string; data: unknown };
    try {
      msg = JSON.parse(event.data as string) as typeof msg;
    } catch (err) {
      reportUnparseableFrame(event, err);
      return;
    }
    const handler = MESSAGE_HANDLERS[msg.event];
    handler?.(msg.data, msg.topic);
  }

  function reportUnparseableFrame(event: MessageEvent, err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const rawSnippet = typeof event.data === "string" ? event.data.slice(0, 500) : "<binary>";
    console.warn("[gateway] Unparseable frame", JSON.stringify({ err: errMsg, raw: rawSnippet }));
    storeAPI.dispatch(
      reportError({
        message: `Unparseable gateway frame: ${errMsg}`,
        source: "gatewayMiddleware",
        severity: "warn",
        stack: err instanceof Error ? err.stack : undefined,
        detail: { raw: rawSnippet },
      })
    );
  }

  function onMarketUpdate(data: unknown) {
    handleMarketUpdate(data as MarketUpdateData);
    storeAPI.dispatch(feedReceived("market"));
  }

  function onOrderEvent(data: unknown, topic?: string) {
    handleOrderEvent(topic ?? "", data as OrderEventData);
    storeAPI.dispatch(feedReceived("orders"));
  }

  function onOrderAck() {
    storeAPI.dispatch(gridApi.util.invalidateTags(["Grid"]));
  }

  function onOrderRejected(data: unknown) {
    const parsed = OrderRejectedSchema.safeParse(data);
    if (!parsed.success) {
      console.warn(
        "[gateway] orderRejected frame failed validation",
        JSON.stringify({ issues: parsed.error.issues, raw: data }).slice(0, 1000)
      );
      storeAPI.dispatch(
        reportError({
          message: "orderRejected frame failed validation",
          source: "gatewayMiddleware",
          severity: "warn",
          detail: { issues: parsed.error.issues, raw: data },
        })
      );
      return;
    }
    const { reason, clientOrderId } = parsed.data;
    console.warn("[gateway] Order rejected by gateway:", reason ?? "");
    storeAPI.dispatch(
      reportError({
        message: `Order rejected by gateway: ${reason ?? "(no reason)"}`,
        source: "gatewayMiddleware",
        severity: "warn",
        detail: { clientOrderId },
      })
    );
    if (clientOrderId) {
      storeAPI.dispatch(orderPatched({ id: clientOrderId, patch: { status: "rejected" } }));
    }
    storeAPI.dispatch(gridApi.util.invalidateTags(["Grid"]));
  }

  async function onAuthIdentity(data: unknown) {
    const identityData = data as { user: AuthUser; limits: TradingLimits };
    storeAPI.dispatch(setUserWithLimits(identityData));
    storeAPI.dispatch(loadGridPrefs() as unknown as UnknownAction);
    // Await prefs before seeding assets so the restored selectedAsset is
    // already in Redux when fetchAssetsAndSeedCandles checks alreadySelected.
    await (storeAPI.dispatch as (a: unknown) => Promise<unknown>)(
      loadUiPrefs() as unknown as UnknownAction
    );
    fetchAssetsAndSeedCandles().then(() => {
      const state = storeAPI.getState() as { ui: { selectedAsset: string | null } };
      if (state.ui.selectedAsset) hydrateNewsForSymbol(state.ui.selectedAsset);
    });
  }

  function onKillAck(data: unknown) {
    const killData = data as {
      scope: KillBlock["scope"];
      scopeValues?: string[];
      scopeValue?: string;
      targetUserId?: string;
      issuedBy: string;
    };
    storeAPI.dispatch(
      blockAdded({
        id: `block-${Date.now()}`,
        scope: killData.scope,
        scopeValues: killData.scopeValues ?? (killData.scopeValue ? [killData.scopeValue] : []),
        targetUserId: killData.targetUserId,
        issuedBy: killData.issuedBy,
        issuedAt: Date.now(),
        fromGateway: true,
      })
    );
    storeAPI.dispatch(gridApi.util.invalidateTags(["Grid"]));
  }

  function onResumeAck() {
    storeAPI.dispatch(allBlocksCleared());
    storeAPI.dispatch(gridApi.util.invalidateTags(["Grid"]));
  }

  function onAlgoHeartbeat(data: unknown) {
    const hb = data as { algo: string; ts?: number };
    if (!isSafeKey(hb.algo)) return;
    storeAPI.dispatch(feedReceived("algo"));
  }

  function onNewsUpdate(data: unknown) {
    storeAPI.dispatch(newsItemReceived(data as NewsItem));
    storeAPI.dispatch(feedReceived("news"));
  }

  function onSignalUpdate(data: unknown) {
    storeAPI.dispatch(signalReceived(data as Signal));
  }

  function onFeatureUpdate(data: unknown) {
    storeAPI.dispatch(featureReceived(data as FeatureVector));
  }

  function onRecommendationUpdate(data: unknown) {
    storeAPI.dispatch(recommendationReceived(data as TradeRecommendation));
  }

  function onAdvisoryUpdate(data: unknown) {
    storeAPI.dispatch(
      advisoryNoteReceived(
        data as {
          jobId: string;
          symbol: string;
          noteId: string;
          content: string;
          provider: string;
          modelId: string;
          createdAt: number;
        }
      )
    );
  }

  function onLlmStateUpdate(data: unknown) {
    storeAPI.dispatch(llmStateReceived(data as LlmSubsystemStatus));
  }

  function onRiskBreaker(data: unknown) {
    const br = data as BreakerEvent;
    const state = storeAPI.getState() as { auth?: { user: AuthUser | null } };
    const actions = breakerActions(br, state.auth?.user?.id);
    if (actions.length === 0) return;
    for (const action of actions) storeAPI.dispatch(action);
    storeAPI.dispatch(breakerFired(br));
  }

  function onSyntheticInstrumentsUpdate(_data: unknown) {
    storeAPI.dispatch(gatewayApi.util.invalidateTags(["SyntheticInstruments"]));
  }

  function onUpgradeStatus(data: unknown) {
    const upgrade = data as { inProgress: boolean; message?: string | null };
    storeAPI.dispatch(
      setUpgradeStatus({ inProgress: upgrade.inProgress, message: upgrade.message ?? null })
    );
  }

  function onServerError(data: unknown) {
    const parsed = ServerErrorSchema.safeParse(data);
    if (parsed.success) {
      const message = parsed.data.message ?? "";
      console.error("[gateway] Server error:", message);
      storeAPI.dispatch(
        reportError({
          message: `Server error: ${message}`,
          source: "gatewayMiddleware",
          severity: "error",
        })
      );
      return;
    }
    console.error(
      "[gateway] Server error frame failed validation",
      JSON.stringify({ issues: parsed.error.issues, raw: data }).slice(0, 1000)
    );
    storeAPI.dispatch(
      reportError({
        message: "Server error frame failed validation",
        source: "gatewayMiddleware",
        severity: "error",
        detail: { issues: parsed.error.issues, raw: data },
      })
    );
  }

  const MESSAGE_HANDLERS: Record<string, ((data: unknown, topic?: string) => void) | undefined> = {
    marketUpdate: onMarketUpdate,
    orderEvent: onOrderEvent,
    orderAck: onOrderAck,
    orderRejected: onOrderRejected,
    authIdentity: onAuthIdentity,
    killAck: onKillAck,
    resumeAck: onResumeAck,
    algoHeartbeat: onAlgoHeartbeat,
    newsUpdate: onNewsUpdate,
    signalUpdate: onSignalUpdate,
    featureUpdate: onFeatureUpdate,
    recommendationUpdate: onRecommendationUpdate,
    advisoryUpdate: onAdvisoryUpdate,
    llmStateUpdate: onLlmStateUpdate,
    riskBreaker: onRiskBreaker,
    syntheticInstrumentsUpdate: onSyntheticInstrumentsUpdate,
    upgradeStatus: onUpgradeStatus,
    error: onServerError,
  };

  async function scheduledReconnect() {
    if (reconnectInFlight) return;
    reconnectInFlight = true;
    try {
      await probeThenConnect();
    } finally {
      reconnectInFlight = false;
    }
  }

  async function probeThenConnect() {
    try {
      const probe = await fetch(`${GATEWAY_URL}/health`, {
        credentials: "include",
        signal: AbortSignal.timeout(5_000),
      });
      if (probe.status === 401) {
        storeAPI.dispatch(
          reportError({
            message: "Gateway returned 401 during reconnect probe, session expired",
            source: "gatewayMiddleware",
            severity: "error",
          })
        );
        storeAPI.dispatch(sessionExpired());
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        return;
      }
    } catch {
      // probe failure is not fatal, try the WS anyway, it has its own backoff
    }
    connect();
  }

  function manualReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws && ws.readyState === WebSocket.CONNECTING) return;
    consecutiveFailures = 0;
    reconnectDelay = RECONNECT_DELAY_INITIAL_MS;
    storeAPI.dispatch(connectionRecovered());
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.close();
      } catch {}
    } else {
      void scheduledReconnect();
    }
  }

  function nudgeReconnectIfStuck(reason: string, silent = false) {
    const state = storeAPI.getState() as { market?: { connected?: boolean } };
    if (state.market?.connected) return;
    if (!started) return;
    if (!silent) {
      storeAPI.dispatch(
        reportError({
          message: `Nudging reconnect: ${reason}`,
          source: "gatewayMiddleware",
          severity: "info",
        })
      );
    }
    manualReconnect();
  }

  function installRecoveryListeners() {
    if (visibilityListenerInstalled) return;
    if (typeof window === "undefined") return;
    visibilityListenerInstalled = true;
    globalThis.addEventListener("online", () => nudgeReconnectIfStuck("browser online event"));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        nudgeReconnectIfStuck("tab became visible");
      }
    });
    // User-activity nudges are opportunistic (every focus/click while
    // disconnected). They're not errors, so dispatched silently to avoid
    // flooding the error transport during outages.
    let lastUserNudgeAt = Number.NEGATIVE_INFINITY;
    const onUserActivity = () => {
      const now = Date.now();
      if (now - lastUserNudgeAt < 5_000) return;
      lastUserNudgeAt = now;
      nudgeReconnectIfStuck("user activity", true);
    };
    globalThis.addEventListener("focus", onUserActivity);
    document.addEventListener("click", onUserActivity);
  }

  function requestCandles(symbol: string): Promise<[Response, Response]> {
    return Promise.all([
      fetch(`${GATEWAY_URL}/candles?instrument=${symbol}&interval=1m&limit=120`, {
        credentials: "include",
      }),
      fetch(`${GATEWAY_URL}/candles?instrument=${symbol}&interval=5m&limit=120`, {
        credentials: "include",
      }),
    ]);
  }

  /** Seeds a symbol's candles, retrying while rate-limited so a 429 is not stored as "no bars". */
  async function loadCandles(symbol: string): Promise<void> {
    for (const delay of [0, ...CANDLE_RETRY_DELAYS_MS]) {
      if (delay > 0) await new Promise((res) => setTimeout(res, delay));
      const [res1m, res5m] = await requestCandles(symbol);
      if (res1m.status !== 429 && res5m.status !== 429) {
        const [candles1m, candles5m] = await Promise.all([
          parseCandles(res1m),
          parseCandles(res5m),
        ]);
        storeAPI.dispatch(candlesSeeded({ symbol, candles: { "1m": candles1m, "5m": candles5m } }));
        return;
      }
    }
  }

  async function fetchCandlesForAsset(symbol: string) {
    if (candleFetchesInFlight.has(symbol)) return;
    candleFetchesInFlight.add(symbol);
    try {
      await loadCandles(symbol);
    } catch {
      storeAPI.dispatch(candlesSeeded({ symbol, candles: { "1m": [], "5m": [] } }));
    } finally {
      candleFetchesInFlight.delete(symbol);
    }
  }

  function onCandlesRequested(symbol: string) {
    const ready = (storeAPI.getState() as { market?: { candlesReady?: Record<string, boolean> } })
      .market?.candlesReady?.[symbol];
    if (!ready) fetchCandlesForAsset(symbol);
  }

  function fetchAssetsAndSeedCandles(): Promise<void> {
    if (candleSeedInFlight) return candleSeedInFlight;
    if (Date.now() - lastCandleSeedStartedAt < CANDLE_SEED_MIN_INTERVAL_MS) {
      return Promise.resolve();
    }
    lastCandleSeedStartedAt = Date.now();
    candleSeedInFlight = seedAssetsAndCandles().finally(() => {
      candleSeedInFlight = null;
    });
    return candleSeedInFlight;
  }

  async function seedAssetsAndCandles() {
    try {
      const r = await fetch(`${GATEWAY_URL}/assets`, { credentials: "include" });
      if (!r.ok) return;
      const data: AssetDef[] = await r.json();
      storeAPI.dispatch(marketSlice.actions.setAssets(data));
      if (data.length === 0) return;
      const alreadySelected = (storeAPI.getState() as { ui: { selectedAsset: string | null } }).ui
        .selectedAsset;
      if (!alreadySelected) storeAPI.dispatch(setSelectedAsset(data[0].symbol));
      // Only the selected symbol up front; charts ask for others as they show them.
      await fetchCandlesForAsset(alreadySelected ?? data[0].symbol);
    } catch {
      // gateway unavailable
    }
  }

  async function hydrateNewsForSymbol(symbol: string) {
    try {
      const dispatch = storeAPI.dispatch as (action: unknown) => Promise<{ data?: NewsItem[] }>;
      const result = await dispatch(
        newsApi.endpoints.getNewsBySymbol.initiate({ symbol, limit: 50 })
      );
      if (result.data && result.data.length > 0) {
        storeAPI.dispatch(newsBatchReceived(result.data));
      }
    } catch {
      // news-aggregator unavailable
    }
  }

  function startGateway() {
    if (started) return;
    started = true;
    installRecoveryListeners();
    connect();
    if (breakerJanitorTimer === null) {
      breakerJanitorTimer = setInterval(() => {
        const state = storeAPI.getState() as {
          breakers?: { active: Array<{ key: string; expiresAt: number }> };
        };
        const active = state.breakers?.active ?? [];
        const now = Date.now();
        for (const a of active) {
          if (a.expiresAt <= now) storeAPI.dispatch(breakerExpired({ key: a.key }));
        }
      }, 1_000);
    }
  }

  function stopBreakerJanitor() {
    if (breakerJanitorTimer !== null) {
      clearInterval(breakerJanitorTimer);
      breakerJanitorTimer = null;
    }
  }

  return (next) => (action: unknown) => {
    const result = next(action);

    if (
      setUser.match(action as Parameters<typeof setUser.match>[0]) ||
      setUserWithLimits.match(action as Parameters<typeof setUserWithLimits.match>[0])
    ) {
      startGateway();
    }

    if (candlesRequested.match(action as Parameters<typeof candlesRequested.match>[0])) {
      onCandlesRequested((action as ReturnType<typeof candlesRequested>).payload);
    }

    if (setSelectedAsset.match(action as Parameters<typeof setSelectedAsset.match>[0])) {
      const symbol = (action as ReturnType<typeof setSelectedAsset>).payload;
      if (symbol) hydrateNewsForSymbol(symbol);
    }

    const type = (action as { type: string }).type;
    if (type === "marketFeed/stop") {
      ws?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopBreakerJanitor();
    }
    if (type === "gateway/reconnect") {
      manualReconnect();
    }
    return result;
  };
};

export const reconnectGateway = () => ({ type: "gateway/reconnect" as const });
