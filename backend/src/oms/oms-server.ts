import "#veta/bootstrap";
/**
 * Order Management System (OMS)
 *
 * Subscribes to: orders.new, orders.kill, orders.resume
 * Publishes to:  orders.submitted, orders.routed, orders.fi.rfq, orders.rejected,
 *                orders.cancelled, orders.resumed, orders.kill.audit, orders.resume.audit
 *
 * Routing logic:
 *   equity  + lit          → orders.routed (→ algo strategies → EMS)
 *   equity  + dark pool    → orders.routed with destinationVenue=DARK1 (→ dark-pool service)
 *   fi      (bond)         → orders.fi.rfq (→ rfq-service)
 *   derivatives + listed   → orders.routed with destinationVenue=XNAS (→ EMS)
 *   derivatives + otc      → orders.routed with destinationVenue=OTC-OPTIONS (→ otc-options service)
 *
 * Information barriers: desk access validated per user before routing.
 * Kill/resume events are captured by observability for regulatory audit.
 * HTTP surface: GET /health
 */
import { SERVICE_TOKEN_HEADER } from "#veta/auth";
import { omsPool } from "#veta/db";
import { CORS_HEADERS, corsOptions, json, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createConsumer, createProducer } from "#veta/messaging";
import type { Desk } from "#veta/primitives";
import { checkRisk } from "#veta/risk-client";
import {
  type OrderKillCommand,
  OrderKillCommandSchema,
  type OrderNew,
  OrderNewSchema,
  type OrderResumeCommand,
  OrderResumeCommandSchema,
} from "#veta/schemas/orders";
import { waitForUrl } from "#veta/wait-for";
import { nowMicros } from "../lib/clock.ts";
import {
  createDailyNotionalLedger,
  createMarketPriceSource,
  createPgDailyNotionalLedger,
  orderReferencePrice,
  tradingDayKey,
} from "./daily-notional.ts";
import { checkExtraLegs, type ExtraLegDeps } from "./extra-legs.ts";
import { buildRegulatoryFields } from "./regulatory.ts";

const PORT = Number(process.env.OMS_PORT) || 5_002;
const VERSION = process.env.COMMIT_SHA || "dev";
const RISK_ENGINE_URL = `http://${process.env.RISK_ENGINE_HOST ?? "localhost"}:${process.env.RISK_ENGINE_PORT ?? "5032"}`;
const RISK_ENGINE_ENABLED = (process.env.RISK_ENGINE_ENABLED ?? "true").toLowerCase() !== "false";
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;
const USER_SERVICE_URL = `http://${
  process.env.USER_SERVICE_HOST ?? "localhost"
}:${process.env.USER_SERVICE_PORT ?? "5008"}`;
const JOURNAL_URL = `http://${process.env.JOURNAL_HOST ?? "localhost"}:${
  process.env.JOURNAL_PORT ?? "5009"
}`;

/** Minimum block size for dark pool routing (shares). */
const DARK_POOL_MIN_BLOCK = Number(process.env.DARK_POOL_MIN_BLOCK ?? "10000");

type MarketType = "lit" | "dark" | "otc";

interface TradingLimits {
  max_order_qty: number;
  max_daily_notional: number;
  allowed_strategies: string[];
  allowed_desks: string[];
  dark_pool_access: boolean;
  client_code?: string | null;
  decision_maker_code?: string | null;
}

const DEFAULT_LIMITS: TradingLimits = {
  max_order_qty: 10_000,
  max_daily_notional: 1_000_000,
  allowed_strategies: [
    "LIMIT",
    "TWAP",
    "POV",
    "VWAP",
    "ICEBERG",
    "SNIPER",
    "ARRIVAL_PRICE",
    "IS",
    "MOMENTUM",
  ],
  allowed_desks: ["equity"],
  dark_pool_access: false,
};

const MARKET_SIM_URL = `http://${
  process.env.MARKET_SIM_HOST ?? "localhost"
}:${process.env.MARKET_SIM_PORT ?? "5000"}`;

const dailyNotional = process.env.OMS_DATABASE_URL
  ? createPgDailyNotionalLedger(omsPool)
  : createDailyNotionalLedger();
const marketPrices = createMarketPriceSource(MARKET_SIM_URL);

const limitsCache = new Map<string, { limits: TradingLimits; expiresAt: number }>();

async function getUserLimits(userId: string): Promise<TradingLimits | null> {
  const now = Date.now();
  const cached = limitsCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.limits;
  limitsCache.delete(userId);

  try {
    const res = await fetch(`${USER_SERVICE_URL}/users/${encodeURIComponent(userId)}/limits`, {
      headers: INTERNAL_SERVICE_TOKEN ? { [SERVICE_TOKEN_HEADER]: INTERNAL_SERVICE_TOKEN } : {},
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) {
      logger.error(`Trading limits lookup for ${userId} failed with status ${res.status}`);
      return null;
    }
    const data = (await res.json()) as {
      max_order_qty: number;
      max_daily_notional: number;
      allowed_strategies: string[];
      allowed_desks?: string[];
      dark_pool_access?: boolean;
      client_code?: string | null;
      decision_maker_code?: string | null;
    };
    const limits: TradingLimits = {
      max_order_qty: data.max_order_qty,
      max_daily_notional: data.max_daily_notional,
      allowed_strategies: data.allowed_strategies,
      allowed_desks: data.allowed_desks ?? ["equity"],
      dark_pool_access: data.dark_pool_access ?? false,
      client_code: data.client_code ?? null,
      decision_maker_code: data.decision_maker_code ?? null,
    };
    limitsCache.set(userId, { limits, expiresAt: now + 30_000 });
    return limits;
  } catch (err) {
    logger.error(`Trading limits lookup for ${userId} failed: ${String(err)}`);
    return null;
  }
}

const lotSizeCache = new Map<string, number>();
let lotSizeCacheExpiry = 0;

async function getAssetLotSize(symbol: string): Promise<number> {
  const now = Date.now();
  if (now < lotSizeCacheExpiry && lotSizeCache.has(symbol)) {
    const cachedLotSize = lotSizeCache.get(symbol);
    if (cachedLotSize !== undefined) return cachedLotSize;
  }
  try {
    const res = await fetch(`${MARKET_SIM_URL}/assets`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return 100;
    const assets = (await res.json()) as { symbol: string; lotSize?: number }[];
    lotSizeCache.clear();
    for (const a of assets) lotSizeCache.set(a.symbol, a.lotSize ?? 100);
    lotSizeCacheExpiry = now + 60_000;
  } catch {
    return 100;
  }
  return lotSizeCache.get(symbol) ?? 100;
}

function deriveDesk(instrumentType?: string): Desk {
  if (instrumentType === "bond") return "fi";
  if (instrumentType === "option") return "derivatives";
  if (instrumentType === "fx") return "fx";
  if (instrumentType === "commodity") return "commodities";
  return "equity";
}

function deriveMarketType(desk: Desk, order: NewOrder, limits: TradingLimits): MarketType {
  if (desk === "fi") return "otc";
  if (desk === "derivatives" && order.optionSpec?.isOtc) return "otc";
  if (desk === "fx" || desk === "commodities") return "lit";
  // Route equity block orders to dark pool when user has access
  if (desk === "equity" && limits.dark_pool_access && order.quantity >= DARK_POOL_MIN_BLOCK)
    return "dark";
  return "lit";
}

function deriveDestinationVenue(desk: Desk, marketType: MarketType): string {
  if (desk === "fi") return "RFQ";
  if (desk === "fx") return "EBS";
  if (desk === "commodities") return "XCME";
  if (marketType === "dark") return "DARK1";
  if (marketType === "otc") return "OTC-OPTIONS";
  return "XNAS";
}

type NewOrder = OrderNew;
type KillCommand = OrderKillCommand;
type ResumeCommand = OrderResumeCommand;

interface ActiveOrder {
  orderId: string;
  clientOrderId: string;
  userId?: string;
  asset: string;
  strategy: string;
  desk: Desk;
  status: "pending" | "working";
}

let seqNum = 1;
/** Prices and risk checks for the other legs of a PAIRS or BASKET order (ADR 0021). */
function extraLegDeps(order: NewOrder): ExtraLegDeps {
  return {
    priceFor: (symbol) => marketPrices.priceFor(symbol),
    riskCheck: async (leg, price) => {
      if (!RISK_ENGINE_ENABLED) return null;
      const result = await checkRisk(RISK_ENGINE_URL, {
        orderId: order.clientOrderId,
        userId: order.userId,
        userRole: order.userRole,
        symbol: leg.asset,
        side: leg.side,
        quantity: leg.quantity,
        limitPrice: price,
        strategy: order.strategy,
        instrumentType: order.instrumentType,
      });
      return result.allowed ? null : result.reasons.join("; ");
    },
  };
}

/**
 * The order's notional for the daily limit, or why it cannot be counted. The other legs of a
 * pairs or basket order are checked and count too (ADR 0021).
 */
async function orderNotional(
  order: NewOrder,
  maxQty: number
): Promise<{ notional: number } | { reason: string }> {
  const referencePrice = orderReferencePrice(
    order.limitPrice,
    order.limitPrice === undefined ? await marketPrices.priceFor(order.asset) : undefined
  );
  if (referencePrice === null) {
    return {
      reason: `No reference price available for ${order.asset}, so the order notional cannot be checked against your daily limit`,
    };
  }
  const extra = await checkExtraLegs(order, maxQty, extraLegDeps(order));
  return extra.ok
    ? { notional: order.quantity * referencePrice + extra.notional }
    : { reason: extra.reason };
}

function nextOrderId(): string {
  return `oms-${Date.now()}-${seqNum++}`;
}

const producer = await createProducer("oms").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published to bus", {
    err,
  });
  return null;
});

if (!RISK_ENGINE_ENABLED) {
  logger.warn("RISK_ENGINE_ENABLED is false: pre-trade risk checks are skipped for every order");
  await producer
    ?.send("audit.events", {
      actorId: "oms",
      actorRole: "system",
      action: "risk_engine_disabled",
      target: "pre-trade-risk",
      detail: { reason: "RISK_ENGINE_ENABLED=false at OMS start" },
    })
    .catch(() => {});
}

const consumer = await createConsumer("oms-new-orders", ["orders.new"]).catch((err) => {
  logger.warn("Cannot subscribe to orders.new", { err });
  return null;
});

const killConsumer = await createConsumer("oms-kill-orders", [
  "orders.kill",
  "orders.resume",
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.kill/orders.resume", { err });
  return null;
});

const activeOrders = new Map<string, ActiveOrder>();
// Secondary index: orderId → clientOrderId for O(1) reverse lookup
const orderIdIndex = new Map<string, string>();

function findActiveOrder(
  orderId: string | null,
  clientOrderId: string | null,
  userId: string | null
): ActiveOrder | undefined {
  let key = clientOrderId;
  if (key === null && orderId !== null) {
    key = orderIdIndex.get(orderId) ?? null;
  }
  if (key === null) return undefined;
  const order = activeOrders.get(key);
  if (!order) return undefined;
  if (userId !== null && order.userId !== userId) return undefined;
  return order;
}

consumer?.onMessage(async (_topic, raw) => {
  const parsed = OrderNewSchema.safeParse(raw);
  if (!parsed.success) {
    const rawPartial = raw as { clientOrderId?: string; userId?: string };
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    logger.warn(`Malformed orders.new message, ${issues}`);
    await producer
      ?.send("orders.rejected", {
        clientOrderId: rawPartial.clientOrderId,
        userId: rawPartial.userId ?? "unknown",
        reason: `schema_invalid: ${issues}`,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }
  const order: NewOrder = parsed.data;

  if (
    order.userRole === "admin" ||
    order.userRole === "compliance" ||
    order.userRole === "sales" ||
    order.userRole === "external-client" ||
    order.userRole === "viewer" ||
    order.userRole === "desk-head" ||
    order.userRole === "risk-manager"
  ) {
    const roleLabel =
      order.userRole === "admin"
        ? "Admin"
        : order.userRole === "compliance"
          ? "Compliance"
          : order.userRole === "sales"
            ? "Sales"
            : order.userRole === "viewer"
              ? "Viewer"
              : order.userRole === "desk-head"
                ? "Desk-head (read-only oversight)"
                : order.userRole === "risk-manager"
                  ? "Risk Manager (read-only oversight)"
                  : "External-client";
    logger.warn(
      `Order rejected, ${order.userRole} user ${order.userId} attempted to submit an order`
    );
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: `${roleLabel} accounts are not permitted to submit orders`,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  const desk = deriveDesk(order.instrumentType);

  const limits = order.userId ? await getUserLimits(order.userId) : DEFAULT_LIMITS;

  if (!limits) {
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: "Trading limits are temporarily unavailable, please retry",
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  if (!limits.allowed_desks.includes(desk)) {
    logger.warn(`Order rejected, user ${order.userId} does not have access to ${desk} desk`);
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: `Your account does not have access to the ${desk} desk`,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  if (!RISK_ENGINE_ENABLED) {
    logger.warn(`Risk-engine disabled, skipping pre-trade checks for ${order.clientOrderId}`);
  } else {
    const riskPrice = orderReferencePrice(
      order.limitPrice,
      order.limitPrice === undefined ? await marketPrices.priceFor(order.asset) : undefined
    );
    const riskResult =
      riskPrice === null
        ? {
            allowed: false,
            reasons: [`No reference price available for ${order.asset}`],
            warnings: [],
          }
        : await checkRisk(RISK_ENGINE_URL, {
            orderId: order.clientOrderId,
            userId: order.userId,
            userRole: order.userRole,
            symbol: order.asset,
            side: order.side,
            quantity: order.quantity,
            limitPrice: riskPrice,
            strategy: order.strategy,
            instrumentType: order.instrumentType,
          });
    if (!riskResult.allowed) {
      const reason = riskResult.reasons.join("; ");
      logger.warn(`Risk-engine rejected order ${order.clientOrderId}: ${reason}`);
      await producer
        ?.send("orders.rejected", {
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          reason: `Risk check failed: ${reason}`,
          ts: Date.now(),
        })
        .catch(() => {});
      return;
    }
    for (const w of riskResult.warnings) {
      logger.info(`Risk warning for ${order.clientOrderId}: ${w}`);
    }
  }

  if (desk === "fi") {
    if (!order.bondSpec) {
      await producer
        ?.send("orders.rejected", {
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          reason: "Bond orders require bondSpec (isin, couponRate, totalPeriods, yieldAtOrder)",
          ts: Date.now(),
        })
        .catch(() => {});
      return;
    }
  }

  if (desk === "derivatives") {
    if (
      !order.optionSpec?.optionType ||
      order.optionSpec?.strike === undefined ||
      order.optionSpec?.expirySecs === undefined
    ) {
      await producer
        ?.send("orders.rejected", {
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          reason: "Option orders require optionSpec (optionType, strike, expirySecs)",
          ts: Date.now(),
        })
        .catch(() => {});
      return;
    }
  }

  // FI uses RFQ, no algo strategy applies. OTC options use bilateral flow.
  // FX and commodities use standard algo strategies (same pool as equity).
  const needsStrategyCheck =
    desk === "equity" ||
    desk === "fx" ||
    desk === "commodities" ||
    (desk === "derivatives" && !order.optionSpec?.isOtc);

  let strategy = (order.strategy ?? "LIMIT").toUpperCase();
  if (desk === "fi") strategy = "LIMIT"; // bonds always LIMIT internally

  if (needsStrategyCheck) {
    if (!limits.allowed_strategies.includes(strategy)) {
      await producer
        ?.send("orders.rejected", {
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          reason: `Strategy ${strategy} is not permitted for your account`,
          ts: Date.now(),
        })
        .catch(() => {});
      return;
    }
  }

  if (order.quantity > limits.max_order_qty) {
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: `Order quantity ${order.quantity} exceeds your limit of ${limits.max_order_qty}`,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  const priced = await orderNotional(order, limits.max_order_qty);
  if ("reason" in priced) {
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: priced.reason,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  const { notional } = priced;
  const dailyDecision = await dailyNotional.reserve(
    order.userId ?? "unknown",
    tradingDayKey(Date.now()),
    notional,
    limits.max_daily_notional
  );
  if (!dailyDecision.allowed) {
    await producer
      ?.send("orders.rejected", {
        clientOrderId: order.clientOrderId,
        userId: order.userId,
        reason: `Order notional $${notional.toLocaleString()} would take today's total above your daily limit of $${limits.max_daily_notional.toLocaleString()} ($${dailyDecision.used.toLocaleString()} already used)`,
        ts: Date.now(),
      })
      .catch(() => {});
    return;
  }

  // Lot size validation, warn but don't hard-reject (algos may work in fractional lots)
  const lotSize = await getAssetLotSize(order.asset);
  if (lotSize > 1 && order.quantity % lotSize !== 0) {
    logger.warn(
      `Order qty ${order.quantity} is not a multiple of lot size ${lotSize} for ${order.asset}`
    );
    // Attach note to the order but do not reject
  }

  const marketType = deriveMarketType(desk, order, limits);
  const destinationVenue = deriveDestinationVenue(desk, marketType);
  const orderId = nextOrderId();
  const ts = Date.now();
  const expiresInSecs = Number(order.expiresAt ?? 0);
  const timeInForce = expiresInSecs <= 0 ? "GTC" : expiresInSecs <= 60 ? "IOC" : "DAY";

  const enriched = {
    orderId,
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    ts,
    timeInForce,
    destinationVenue,
    accountId: process.env.OMS_ACCOUNT_ID ?? "ACC-001",
    asset: order.asset,
    side: order.side,
    quantity: order.quantity,
    limitPrice: order.limitPrice,
    expiresAt: order.expiresAt,
    strategy,
    algoParams: order.algoParams ?? {},
    instrumentType: order.instrumentType ?? "equity",
    desk,
    marketType,
    bondSpec: order.bondSpec,
    optionSpec: order.optionSpec,
    tsMicros: nowMicros(),
    ...buildRegulatoryFields({
      userId: order.userId,
      strategy,
      limitPrice: order.limitPrice,
      clientCode: limits.client_code,
      decisionMakerCode: limits.decision_maker_code,
      lei: process.env.FIRM_LEI,
    }),
  };

  logger.info(
    `Accepted ${strategy} order ${orderId}: ${order.side} ${order.quantity} ${order.asset} ` +
      `desk=${desk} marketType=${marketType} venue=${destinationVenue} (user=${
        order.userId ?? "unknown"
      })`
  );

  if (order.clientOrderId) {
    activeOrders.set(order.clientOrderId, {
      orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      asset: order.asset,
      strategy,
      desk,
      status: "pending",
    });
    orderIdIndex.set(orderId, order.clientOrderId);
  }

  await producer?.send("orders.submitted", enriched).catch(() => {});

  if (desk === "fi") {
    // FI orders go to RFQ service, not via algo strategies
    await producer?.send("orders.fi.rfq", { ...enriched, routedAt: Date.now() }).catch(() => {});
    logger.info(`Bond order ${orderId} routed to RFQ service (${order.bondSpec?.symbol})`);
  } else {
    await producer?.send("orders.routed", { ...enriched, routedAt: Date.now() }).catch(() => {});
  }
});

killConsumer?.onMessage(async (topic, raw) => {
  const ts = Date.now();

  if (topic === "orders.kill") {
    const parsed = OrderKillCommandSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      logger.warn(`Malformed orders.kill, dropped: ${issues}`);
      return;
    }
    const cmd: KillCommand = parsed.data;
    const { scope, scopeValue, targetUserId, issuedBy, issuedByRole } = cmd;

    if (issuedByRole !== "admin" && targetUserId && targetUserId !== issuedBy) {
      logger.warn(
        `Kill rejected, trader ${issuedBy} attempted to kill orders for user ${targetUserId}`
      );
      return;
    }

    const isOwned = (order: ActiveOrder) => issuedByRole === "admin" || order.userId === issuedBy;

    const toCancel: ActiveOrder[] = [];
    for (const order of activeOrders.values()) {
      if (scope === "all") {
        if (isOwned(order)) toCancel.push(order);
      } else if (scope === "user") {
        const targetId = issuedByRole === "admin" && targetUserId ? targetUserId : issuedBy;
        if (order.userId === targetId) toCancel.push(order);
      } else if (scope === "algo") {
        if (order.strategy === scopeValue && isOwned(order)) {
          toCancel.push(order);
        }
      } else if (scope === "market") {
        if (
          (!scopeValue || order.asset.startsWith(scopeValue) || scopeValue === "*") &&
          isOwned(order)
        )
          toCancel.push(order);
      } else if (scope === "symbol") {
        if (order.asset === scopeValue && isOwned(order)) toCancel.push(order);
      }
    }

    if (toCancel.length === 0) {
      logger.info(
        `Kill command from ${issuedBy}: no matching active orders (scope=${scope} scopeValue=${
          scopeValue ?? "n/a"
        })`
      );
      return;
    }

    logger.info(
      `Kill command from ${issuedBy} (role=${issuedByRole}): cancelling ${toCancel.length} orders`
    );

    for (const order of toCancel) {
      activeOrders.delete(order.clientOrderId);
      orderIdIndex.delete(order.orderId);
      await producer
        ?.send("orders.cancelled", {
          orderId: order.orderId,
          clientOrderId: order.clientOrderId,
          userId: order.userId,
          asset: order.asset,
          strategy: order.strategy,
          desk: order.desk,
          reason: `Killswitch: ${scope}${scopeValue ? `=${scopeValue}` : ""}`,
          issuedBy,
          issuedByRole,
          ts,
        })
        .catch(() => {});
    }

    await producer
      ?.send("orders.kill.audit", {
        scope,
        scopeValue,
        targetUserId,
        issuedBy,
        issuedByRole,
        cancelledCount: toCancel.length,
        cancelledIds: toCancel.map((o) => o.clientOrderId),
        ts,
      })
      .catch(() => {});
  }

  if (topic === "orders.resume") {
    const parsed = OrderResumeCommandSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      logger.warn(`Malformed orders.resume, dropped: ${issues}`);
      return;
    }
    const cmd: ResumeCommand = parsed.data;
    const { scope, scopeValue, targetUserId, resumeAt, issuedBy, issuedByRole } = cmd;
    const effectiveAt = resumeAt && resumeAt > ts ? resumeAt : ts;
    const delayMs = effectiveAt - ts;

    const doResume = async () => {
      logger.info(
        `Resume command from ${issuedBy} (role=${issuedByRole}): scope=${scope} scopeValue=${
          scopeValue ?? "n/a"
        }`
      );
      await producer
        ?.send("orders.resumed", {
          scope,
          scopeValue,
          targetUserId,
          issuedBy,
          issuedByRole,
          ts: Date.now(),
        })
        .catch(() => {});
      await producer
        ?.send("orders.resume.audit", {
          scope,
          scopeValue,
          targetUserId,
          issuedBy,
          issuedByRole,
          resumeAt: effectiveAt,
          ts: Date.now(),
        })
        .catch(() => {});
    };

    if (delayMs > 0) {
      logger.info(`Resume scheduled in ${delayMs}ms`);
      setTimeout(() => {
        doResume().catch(() => {});
      }, delayMs);
    } else {
      await doResume();
    }
  }
});

logger.info(`Listening for orders.new on message bus`);
if (!process.env.OMS_DATABASE_URL) {
  logger.warn(
    "OMS_DATABASE_URL not set — daily notional ledger is in-process only (resets on restart, not shared across replicas)"
  );
}

interface JournalOrder {
  id: string;
  clientOrderId?: string;
  status: string;
  expiresAt: number;
  userId?: string;
}

const EXPIRE_LOOKBACK_MS = 6 * 60 * 60 * 1_000;

async function expireOrphanedOrders() {
  try {
    const res = await fetch(`${JOURNAL_URL}/orders?limit=500&lookbackMs=${EXPIRE_LOOKBACK_MS}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return;
    const orders = (await res.json()) as JournalOrder[];
    const now = Date.now();
    const expired = orders.filter(
      (o) => (o.status === "pending" || o.status === "working") && o.expiresAt < now
    );
    await Promise.all(
      expired.map((o) =>
        producer
          ?.send("orders.expired", {
            orderId: o.id,
            clientOrderId: o.clientOrderId ?? o.id,
            userId: o.userId,
            ts: now,
            reason: "expired_on_oms_restart",
          })
          .catch(() => {})
      )
    );
    for (const o of expired) {
      logger.info(`Expired orphaned order ${o.id}`);
    }
  } catch {
    /* journal may not be up yet, or fetch timed out */
  }
}

(async () => {
  const ready = await waitForUrl(`${JOURNAL_URL}/health`, {
    timeoutMs: 60_000,
  });
  if (!ready) logger.warn("journal not reachable after 60s, expire-orphan loop will start anyway");
  expireOrphanedOrders().catch(() => {});
  setInterval(() => {
    expireOrphanedOrders().catch(() => {});
  }, 15_000);
})();

serveFetch({ port: PORT }, (req) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return corsOptions();
  if (url.pathname === "/orders/active" && req.method === "GET") {
    const orderId = url.searchParams.get("orderId");
    const clientOrderId = url.searchParams.get("clientOrderId");
    const userId = url.searchParams.get("userId");
    if (orderId === null && clientOrderId === null) {
      return json({ error: "orderId or clientOrderId is required" }, 400);
    }
    const order = findActiveOrder(orderId, clientOrderId, userId);
    return json(order ? { active: true, desk: order.desk } : { active: false });
  }
  if (url.pathname === "/health" && req.method === "GET") {
    return json({
      service: "oms",
      version: VERSION,
      status: "ok",
      riskEngineEnabled: RISK_ENGINE_ENABLED,
    });
  }
  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
});
