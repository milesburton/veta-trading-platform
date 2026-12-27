import "#veta/bootstrap";
import { serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { DailyBudget } from "./daily-budget.ts";
import { DecisionEngine } from "./decision-engine.ts";
import { isDeskExtendedHours, isDeskOpen } from "./desk-calendar.ts";
import { GatewaySocket } from "./gateway-socket.ts";
import { createMarketGate } from "./market-gate.ts";
import { nextDelayMs } from "./pacing.ts";
import { interpretOrderEvent, PricesSchema } from "./payloads.ts";
import { PositionTracker } from "./position-tracker.ts";
import { TokenClient } from "./token-client.ts";

const PORT = Number(process.env.SYNTHETIC_TRADER_PORT) || 5_031;
const VERSION = process.env.COMMIT_SHA || "dev";

const GATEWAY_WS_URL = process.env.GATEWAY_WS_URL ?? "ws://gateway:5011/ws/gateway";
const USER_SERVICE_URL = process.env.USER_SERVICE_URL ?? "http://user-service:5008";
const MARKET_SIM_URL = `http://${process.env.MARKET_SIM_HOST ?? "market-sim"}:${
  process.env.MARKET_SIM_PORT ?? "5000"
}`;

const OAUTH_CLIENT_ID = process.env.OAUTH_CLIENT_ID ?? "veta-automation";
const USER_ID = process.env.SYNTHETIC_TRADER_USER_ID ?? "synthetic-trader-1";
const PASSWORD = process.env.SYNTHETIC_TRADER_PASSWORD ?? "";
const ARCHETYPE_ID = process.env.SYNTHETIC_TRADER_ARCHETYPE ?? "equity-high-touch";
const ENABLED = process.env.SYNTHETIC_TRADER_ENABLED === "true";
const DRY_RUN = process.env.SYNTHETIC_TRADER_DRY_RUN !== "false";
const MIN_PACE_MS = Number(process.env.SYNTHETIC_TRADER_MIN_PACE_MS) || 30_000;
const MAX_PACE_MS = Number(process.env.SYNTHETIC_TRADER_MAX_PACE_MS) || 480_000;
const SYMBOLS = process.env.SYNTHETIC_TRADER_SYMBOLS?.split(",").map((s) => s.trim());
const DAILY_NOTIONAL_CAP = Number(process.env.SYNTHETIC_TRADER_DAILY_NOTIONAL_CAP) || 500_000;
const IGNORE_MARKET_HOURS = process.env.SYNTHETIC_TRADER_IGNORE_MARKET_HOURS === "true";

if (ENABLED && !PASSWORD) {
  logger.error("synthetic-trader: SYNTHETIC_TRADER_PASSWORD is required when enabled, exiting");
  process.exit(1);
}

function startTrading(): void {
  const tracker = new PositionTracker();
  const engine = new DecisionEngine({
    archetypeId: ARCHETYPE_ID,
    userId: USER_ID,
    symbols: SYMBOLS,
  });

  let latestPrices: Record<string, number> = {};
  const today = () => new Date().toISOString().slice(0, 10);
  const budget = new DailyBudget(DAILY_NOTIONAL_CAP, today());

  let submitted = 0;
  let filled = 0;
  let rejected = 0;

  async function refreshPrices(): Promise<void> {
    try {
      const res = await fetch(`${MARKET_SIM_URL}/prices`);
      if (res.ok) {
        const parsed = PricesSchema.safeParse(await res.json());
        if (parsed.success) {
          latestPrices = parsed.data;
        } else {
          logger.warn("synthetic-trader: ignoring malformed /prices payload", {
            issues: parsed.error.issues,
          });
        }
      }
    } catch (err) {
      logger.warn("synthetic-trader: failed to refresh prices", { err });
    }
  }
  const gate = createMarketGate({
    desk: engine.desk,
    ignoreHours: IGNORE_MARKET_HOURS,
    onResume: () => {
      refreshPrices();
      tokenClient.refreshNow();
    },
  });
  setInterval(() => gate.paused || refreshPrices(), 15_000);
  refreshPrices();

  function recordRejection(rejection: { clientOrderId?: string | null; reason: string }): void {
    rejected += 1;
    tracker.recordTerminal(rejection.clientOrderId);
    budget.release(rejection.clientOrderId);
    logger.warn(`synthetic-trader: order rejected: ${rejection.reason}`, {
      clientOrderId: rejection.clientOrderId,
    });
  }

  const socket = new GatewaySocket(GATEWAY_WS_URL, {
    onAuthIdentity: (identity) => {
      logger.info(`synthetic-trader: authenticated as ${identity.user.id} (${identity.user.role})`);
    },
    onAuthError: (reason) => {
      logger.error(`synthetic-trader: auth error: ${reason}`);
    },
    onOrderAck: (ack) => {
      submitted += 1;
      tracker.recordAck({
        clientOrderId: ack.clientOrderId,
        asset: ack.asset,
        side: ack.side,
        quantity: ack.quantity,
        limitPrice: ack.limitPrice,
      });
      logger.info(`synthetic-trader: order acked ${ack.side} ${ack.quantity} ${ack.asset}`, {
        clientOrderId: ack.clientOrderId,
        strategy: ack.strategy,
      });
    },
    onOrderRejected: recordRejection,
    onOrderEvent: (event) => {
      const interpreted = interpretOrderEvent(event.topic, event.data);
      switch (interpreted.kind) {
        case "filled":
          filled += 1;
          budget.recordFill(
            today(),
            interpreted.clientOrderId,
            interpreted.filledQty,
            interpreted.avgFillPrice
          );
          if (interpreted.terminal) tracker.recordTerminal(interpreted.clientOrderId);
          break;
        case "terminated":
          tracker.recordTerminal(interpreted.clientOrderId);
          budget.release(interpreted.clientOrderId);
          break;
        case "rejected":
          recordRejection(interpreted);
          break;
        case "malformed":
          logger.warn("synthetic-trader: ignoring malformed order event", {
            topic: event.topic,
            issues: interpreted.issues,
          });
          break;
        case "ignored":
          break;
      }
    },
  });

  const tokenClient = new TokenClient({
    userServiceUrl: USER_SERVICE_URL,
    clientId: OAUTH_CLIENT_ID,
    username: USER_ID,
    password: PASSWORD,
  });

  function scheduleNextTick(): void {
    setTimeout(gatedTick, nextDelayMs(MIN_PACE_MS, MAX_PACE_MS));
  }

  // Sleeps through closed hours rather than waking up only to skip the tick.
  function gatedTick(): void {
    const pauseMs = gate.check(new Date());
    if (pauseMs > 0) setTimeout(gatedTick, pauseMs);
    else tick();
  }

  function tick(): void {
    scheduleNextTick();
    if (!socket.isReady) {
      logger.info("synthetic-trader: tick skipped, socket not ready");
      return;
    }

    const decision = engine.decide(tracker, (symbol) => latestPrices[symbol]);
    if (decision.kind === "skip") {
      logger.info(`synthetic-trader: tick skipped, ${decision.skippedReason}`);
      return;
    }

    const order = decision.order;
    if (!isDeskOpen(order.desk, new Date())) {
      logger.info("synthetic-trader: tick skipped, outside market hours", { desk: order.desk });
      return;
    }
    if (isDeskExtendedHours(order.desk, new Date())) {
      if (Math.random() > 0.1) {
        logger.info("synthetic-trader: tick skipped, reduced activity in extended hours", {
          desk: order.desk,
        });
        return;
      }
      order.strategy = "LIMIT";
    }
    if (DRY_RUN) {
      logger.info("synthetic-trader: dry-run, would submit order", { order });
      return;
    }

    const reserved = budget.tryReserve(
      today(),
      order.clientOrderId,
      order.quantity,
      order.limitPrice ?? 0
    );
    if (!reserved) {
      logger.info("synthetic-trader: tick skipped, self-imposed daily notional cap reached");
      return;
    }
    socket.submitOrder(order);
  }

  logger.info("synthetic-trader: booting", {
    archetype: ARCHETYPE_ID,
    userId: USER_ID,
    enabled: ENABLED,
    dryRun: DRY_RUN,
    minPaceMs: MIN_PACE_MS,
    maxPaceMs: MAX_PACE_MS,
    dailyNotionalCap: DAILY_NOTIONAL_CAP,
    symbols: SYMBOLS,
    ignoreMarketHours: IGNORE_MARKET_HOURS,
  });

  socket.connect();
  tokenClient.start(
    (token) => socket.authenticate(token),
    () => !gate.paused
  );
  scheduleNextTick();

  setInterval(() => {
    logger.info("synthetic-trader: hourly summary", {
      submitted,
      filled,
      rejected,
      openOrders: tracker.openOrderCount(),
      ...budget.snapshot(today()),
    });
  }, 60 * 60_000);
}

if (ENABLED) {
  startTrading();
} else {
  logger.info("synthetic-trader: disabled, serving health endpoint only", {
    archetype: ARCHETYPE_ID,
    userId: USER_ID,
  });
}

serveFetch({ port: PORT }, (req) => {
  const url = new URL(req.url);
  if (url.pathname === "/health") {
    return new Response(
      JSON.stringify({ service: "synthetic-trader", version: VERSION, status: "ok" }),
      { headers: { "Content-Type": "application/json" } }
    );
  }
  return new Response("Not found", { status: 404 });
});
