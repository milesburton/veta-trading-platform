import "#veta/bootstrap";
import { getCookieToken } from "#veta/auth";
import { decodePathSegment, serveFetch } from "#veta/http";
import { logger, registerLogSink } from "#veta/logger";
import { createConsumer, createProducer } from "#veta/messaging";
import { clientIp, RateLimiter, rateLimitResponse } from "#veta/rate-limit";
import { recordGauge } from "#veta/telemetry";
import { SERVICE_REGISTRY } from "../../../shared/serviceRegistry.ts";
import { startClockMonitor } from "../lib/clock.ts";
import { createS3Client } from "../lib/s3.ts";
import { serveDir } from "../lib/static-files.ts";
import { notifyOperators, sendDailySummary } from "../notifications/discord-notifier.ts";
import { getTicketingHealth, startTicketingHealthMonitor } from "../notifications/ticketing.ts";
import { decideAccessLog, type ThrottleEntry } from "./access-log-throttle.ts";
import {
  createAlertRouter,
  createAuditChainWatch,
  createRejectionWatch,
  createServiceWatch,
  routeKillSwitchEvent,
} from "./alert-router.ts";
import {
  type AuditAnchorWatch,
  createAuditAnchorWatch,
  createS3AnchorStore,
} from "./audit-anchor.ts";
import { handleSessionEvent, makeValidateToken } from "./auth.ts";
import { broadcastAll, broadcastToRoles, broadcastToUser } from "./connections.ts";
import {
  type AuthenticatedUser,
  type AuthResult,
  type GatewayContext,
  isResponse,
  type UserLimits,
} from "./context.ts";
import { startDailySummary } from "./daily-summary.ts";
import { resolveInfraHealthPath } from "./infra-health-paths.ts";
import { LoadAgent } from "./load-agent.ts";
import { platformStats } from "./platform-stats.ts";
import {
  buildAuditEvent,
  classifyPrivileged,
  makeAuditPublisher,
  runWithAudit,
} from "./privileged-audit.ts";
import { LONG_POST_TIMEOUT_MS, proxyGet, proxyPost, proxyPut } from "./proxy.ts";
import { createRefPriceCache } from "./ref-prices.ts";
import { classifyRequestSource } from "./request-source.ts";
import { handleAdminRoute } from "./routes/admin.ts";
import { handleAlertsRoute } from "./routes/alerts.ts";
import { handleAnalyticsRoute } from "./routes/analytics.ts";
import { handleBugReportRoute } from "./routes/bug-report.ts";
import { handleComplianceRoute } from "./routes/compliance.ts";
import { handleLoadgenAnnounceRoute } from "./routes/loadgen-announce.ts";
import { handleLogsRoute, recordLogLine } from "./routes/logs.ts";
import { handleProxiedOrRatesRoutes } from "./routes/proxied.ts";
import { handleScenariosRoute } from "./routes/scenarios.ts";
import { handleTelemetryRoute } from "./routes/telemetry.ts";
import { handleTicketAttachmentsRoute } from "./routes/ticket-attachments.ts";
import { handleWebSocketRoute } from "./routes/websocket.ts";
import {
  buildServicesStatus,
  type ProbeTarget,
  pollServices,
  type ServiceStatusEntry,
  toHealthFlags,
  withoutMeta,
} from "./service-status.ts";
import { handleHealth, handleSystemStatus, makeMarketSimWsProxy } from "./system-status.ts";
import { proxyWithWake } from "./wake.ts";

const PORT = Number(process.env.GATEWAY_PORT) || 5_011;
const VERSION = process.env.COMMIT_SHA || "dev";
const STARTED_AT = Date.now();

startTicketingHealthMonitor();

registerLogSink((level, msg, raw) => {
  recordLogLine({ service: "gateway", level, message: msg }, raw);
});

const MARKET_SIM_URL = `http://${process.env.MARKET_SIM_HOST ?? "localhost"}:${process.env.MARKET_SIM_PORT ?? "5000"}`;
const JOURNAL_URL = `http://${process.env.JOURNAL_HOST ?? "localhost"}:${process.env.JOURNAL_PORT ?? "5009"}`;
const USER_SERVICE_URL = `http://${process.env.USER_SERVICE_HOST ?? "localhost"}:${process.env.USER_SERVICE_PORT ?? "5008"}`;
const ANALYTICS_URL = `http://${process.env.ANALYTICS_HOST ?? "localhost"}:${process.env.ANALYTICS_PORT ?? "5014"}`;
const MARKET_DATA_URL = `http://${process.env.MARKET_DATA_HOST ?? "localhost"}:${process.env.MARKET_DATA_PORT ?? "5015"}`;
const MARKET_DATA_ADAPTERS_URL = `http://${process.env.MARKET_DATA_ADAPTERS_HOST ?? "localhost"}:${process.env.MARKET_DATA_ADAPTERS_PORT ?? "5016"}`;
const FEATURE_ENGINE_URL = `http://${process.env.FEATURE_ENGINE_HOST ?? "localhost"}:${process.env.FEATURE_ENGINE_PORT ?? "5017"}`;
const SIGNAL_ENGINE_URL = `http://${process.env.SIGNAL_ENGINE_HOST ?? "localhost"}:${process.env.SIGNAL_ENGINE_PORT ?? "5018"}`;
const RECOMMENDATION_ENGINE_URL = `http://${process.env.RECOMMENDATION_ENGINE_HOST ?? "localhost"}:${process.env.RECOMMENDATION_ENGINE_PORT ?? "5019"}`;
const SCENARIO_ENGINE_URL = `http://${process.env.SCENARIO_ENGINE_HOST ?? "localhost"}:${process.env.SCENARIO_ENGINE_PORT ?? "5020"}`;
const LLM_ADVISORY_URL = `http://${process.env.LLM_ADVISORY_HOST ?? "localhost"}:${process.env.LLM_ADVISORY_PORT ?? "5024"}`;
const LLM_WORKER_URL = `http://${process.env.LLM_WORKER_HOST ?? "localhost"}:${process.env.LLM_WORKER_PORT ?? "5033"}`;
const EMS_URL = `http://${process.env.EMS_HOST ?? "localhost"}:${process.env.EMS_PORT ?? "5001"}`;
const OMS_URL = `http://${process.env.OMS_HOST ?? "localhost"}:${process.env.OMS_PORT ?? "5002"}`;
const LIMIT_ALGO_URL = `http://${process.env.LIMIT_ALGO_HOST ?? "localhost"}:${process.env.LIMIT_ALGO_PORT ?? "5003"}`;
const TWAP_ALGO_URL = `http://${process.env.TWAP_ALGO_HOST ?? "localhost"}:${process.env.TWAP_ALGO_PORT ?? "5004"}`;
const POV_ALGO_URL = `http://${process.env.POV_ALGO_HOST ?? "localhost"}:${process.env.POV_ALGO_PORT ?? "5005"}`;
const VWAP_ALGO_URL = `http://${process.env.VWAP_ALGO_HOST ?? "localhost"}:${process.env.VWAP_ALGO_PORT ?? "5006"}`;
const KAFKA_RELAY_URL = `http://${process.env.KAFKA_RELAY_HOST ?? "localhost"}:${process.env.KAFKA_RELAY_PORT ?? "5007"}`;
const FIX_ARCHIVE_URL = `http://${process.env.FIX_ARCHIVE_HOST ?? "localhost"}:${process.env.FIX_ARCHIVE_PORT ?? "5012"}`;
const FIX_EXCHANGE_HEALTH_URL = `http://${process.env.FIX_EXCHANGE_HOST ?? "localhost"}:${
  Number(process.env.FIX_EXCHANGE_PORT ?? "9880") - 1
}`;
const ICEBERG_ALGO_URL = `http://${process.env.ICEBERG_ALGO_HOST ?? "localhost"}:${process.env.ICEBERG_ALGO_PORT ?? "5021"}`;
const SNIPER_ALGO_URL = `http://${process.env.SNIPER_ALGO_HOST ?? "localhost"}:${process.env.SNIPER_ALGO_PORT ?? "5022"}`;
const ARRIVAL_PRICE_ALGO_URL = `http://${process.env.ARRIVAL_PRICE_ALGO_HOST ?? "localhost"}:${process.env.ARRIVAL_PRICE_ALGO_PORT ?? "5023"}`;
const MOMENTUM_ALGO_URL = `http://${process.env.MOMENTUM_ALGO_HOST ?? "localhost"}:${process.env.MOMENTUM_ALGO_PORT ?? "5025"}`;
const ALGO_HOST_URL = `http://${process.env.ALGO_HOST_HOST ?? "localhost"}:${process.env.ALGO_HOST_PORT ?? "5044"}`;
const IS_ALGO_URL = `http://${process.env.IS_ALGO_HOST ?? "localhost"}:${process.env.IS_ALGO_PORT ?? "5026"}`;
const DARK_POOL_URL = `http://${process.env.DARK_POOL_HOST ?? "localhost"}:${process.env.DARK_POOL_PORT ?? "5027"}`;
const CCP_SERVICE_URL = `http://${process.env.CCP_SERVICE_HOST ?? "localhost"}:${process.env.CCP_SERVICE_PORT ?? "5028"}`;
const RFQ_SERVICE_URL = `http://${process.env.RFQ_SERVICE_HOST ?? "localhost"}:${process.env.RFQ_SERVICE_PORT ?? "5029"}`;
const PRODUCT_SERVICE_URL = `http://${process.env.PRODUCT_SERVICE_HOST ?? "localhost"}:${process.env.PRODUCT_SERVICE_PORT ?? "5030"}`;
const NEWS_AGGREGATOR_URL = `http://${process.env.NEWS_AGGREGATOR_HOST ?? "localhost"}:${process.env.NEWS_AGGREGATOR_PORT ?? "5013"}`;
const FIX_GATEWAY_URL = `http://${process.env.FIX_GATEWAY_HOST ?? "localhost"}:${process.env.FIX_GATEWAY_PORT ?? "9881"}`;
const REPLAY_URL = `http://${process.env.REPLAY_HOST ?? "localhost"}:${process.env.REPLAY_PORT ?? "5031"}`;
const RISK_ENGINE_URL = `http://${process.env.RISK_ENGINE_HOST ?? "localhost"}:${process.env.RISK_ENGINE_PORT ?? "5032"}`;
const DISCORD_BOT_URL = `http://${process.env.DISCORD_BOT_HOST ?? "localhost"}:${process.env.DISCORD_BOT_PORT ?? "5034"}`;
const SYNTHETIC_TRADER_EQUITY_HIGH_TOUCH_URL = `http://${process.env.SYNTHETIC_TRADER_EQUITY_HIGH_TOUCH_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_EQUITY_HIGH_TOUCH_PORT ?? "5043"}`;
const SYNTHETIC_TRADER_EQUITY_LOW_TOUCH_URL = `http://${process.env.SYNTHETIC_TRADER_EQUITY_LOW_TOUCH_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_EQUITY_LOW_TOUCH_PORT ?? "5036"}`;
const SYNTHETIC_TRADER_FX_ELECTRONIC_URL = `http://${process.env.SYNTHETIC_TRADER_FX_ELECTRONIC_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_FX_ELECTRONIC_PORT ?? "5037"}`;
const SYNTHETIC_TRADER_FX_HIGH_TOUCH_URL = `http://${process.env.SYNTHETIC_TRADER_FX_HIGH_TOUCH_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_FX_HIGH_TOUCH_PORT ?? "5038"}`;
const SYNTHETIC_TRADER_FI_VOICE_URL = `http://${process.env.SYNTHETIC_TRADER_FI_VOICE_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_FI_VOICE_PORT ?? "5039"}`;
const SYNTHETIC_TRADER_DERIVATIVES_HIGH_TOUCH_URL = `http://${process.env.SYNTHETIC_TRADER_DERIVATIVES_HIGH_TOUCH_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_DERIVATIVES_HIGH_TOUCH_PORT ?? "5040"}`;
const SYNTHETIC_TRADER_DERIVATIVES_LOW_TOUCH_URL = `http://${process.env.SYNTHETIC_TRADER_DERIVATIVES_LOW_TOUCH_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_DERIVATIVES_LOW_TOUCH_PORT ?? "5041"}`;
const SYNTHETIC_TRADER_COMMODITIES_VOICE_URL = `http://${process.env.SYNTHETIC_TRADER_COMMODITIES_VOICE_HOST ?? "localhost"}:${process.env.SYNTHETIC_TRADER_COMMODITIES_VOICE_PORT ?? "5042"}`;
const POSTGRES_HEALTH_URL = `http://${process.env.POSTGRES_HEALTH_HOST ?? "localhost"}:${process.env.POSTGRES_HEALTH_PORT ?? "8100"}`;
const REDPANDA_ADMIN_URL = `http://${process.env.REDPANDA_ADMIN_HOST ?? "localhost"}:${process.env.REDPANDA_ADMIN_PORT ?? "9644"}`;
const OLLAMA_URL = `http://${process.env.OLLAMA_HOST ?? "localhost"}:${process.env.OLLAMA_PORT ?? "11434"}`;
const GRAFANA_URL = `http://${process.env.GRAFANA_HOST ?? "localhost"}:${process.env.GRAFANA_PORT ?? "3000"}`;
const PROMETHEUS_URL = `http://${process.env.PROMETHEUS_HOST ?? "localhost"}:${process.env.PROMETHEUS_PORT ?? "9090"}`;

const LONG_RUNNING_POSTS: ReadonlySet<string> = new Set(["llm-advisory/parse-ticket"]);

const SVC_PROXY: Record<string, string> = {
  "market-sim": MARKET_SIM_URL,
  ems: EMS_URL,
  oms: OMS_URL,
  "limit-algo": LIMIT_ALGO_URL,
  "twap-algo": TWAP_ALGO_URL,
  "pov-algo": POV_ALGO_URL,
  "vwap-algo": VWAP_ALGO_URL,
  observability: KAFKA_RELAY_URL,
  journal: JOURNAL_URL,
  "fix-archive": FIX_ARCHIVE_URL,
  "fix-gateway": FIX_GATEWAY_URL,
  "fix-exchange": FIX_EXCHANGE_HEALTH_URL,
  "kafka-relay": KAFKA_RELAY_URL,
  "user-service": USER_SERVICE_URL,
  "news-aggregator": NEWS_AGGREGATOR_URL,
  analytics: ANALYTICS_URL,
  "market-data": MARKET_DATA_URL,
  "market-data-adapters": MARKET_DATA_ADAPTERS_URL,
  "feature-engine": FEATURE_ENGINE_URL,
  "signal-engine": SIGNAL_ENGINE_URL,
  "recommendation-engine": RECOMMENDATION_ENGINE_URL,
  "scenario-engine": SCENARIO_ENGINE_URL,
  "iceberg-algo": ICEBERG_ALGO_URL,
  "sniper-algo": SNIPER_ALGO_URL,
  "arrival-price-algo": ARRIVAL_PRICE_ALGO_URL,
  "llm-advisory": LLM_ADVISORY_URL,
  "llm-worker": LLM_WORKER_URL,
  "momentum-algo": MOMENTUM_ALGO_URL,
  "algo-host": ALGO_HOST_URL,
  "is-algo": IS_ALGO_URL,
  "dark-pool": DARK_POOL_URL,
  "ccp-service": CCP_SERVICE_URL,
  "rfq-service": RFQ_SERVICE_URL,
  "product-service": PRODUCT_SERVICE_URL,
  replay: REPLAY_URL,
  "replay-service": REPLAY_URL,
  "risk-engine": RISK_ENGINE_URL,
  "discord-bot": DISCORD_BOT_URL,
  "synthetic-trader-equity-high-touch": SYNTHETIC_TRADER_EQUITY_HIGH_TOUCH_URL,
  "synthetic-trader-equity-low-touch": SYNTHETIC_TRADER_EQUITY_LOW_TOUCH_URL,
  "synthetic-trader-fx-electronic": SYNTHETIC_TRADER_FX_ELECTRONIC_URL,
  "synthetic-trader-fx-high-touch": SYNTHETIC_TRADER_FX_HIGH_TOUCH_URL,
  "synthetic-trader-fi-voice": SYNTHETIC_TRADER_FI_VOICE_URL,
  "synthetic-trader-derivatives-high-touch": SYNTHETIC_TRADER_DERIVATIVES_HIGH_TOUCH_URL,
  "synthetic-trader-derivatives-low-touch": SYNTHETIC_TRADER_DERIVATIVES_LOW_TOUCH_URL,
  "synthetic-trader-commodities-voice": SYNTHETIC_TRADER_COMMODITIES_VOICE_URL,
  "postgres-health": POSTGRES_HEALTH_URL,
  redpanda: REDPANDA_ADMIN_URL,
  ollama: OLLAMA_URL,
  grafana: GRAFANA_URL,
  prometheus: PROMETHEUS_URL,
};

const SVC_SPEC_BY_COMPOSE_NAME = new Map(SERVICE_REGISTRY.map((s) => [s.composeName, s]));

// docs: /reference/api-gateway/
// #region docs:svc-min-roles
const SVC_MIN_ROLES: Record<string, Set<string>> = {
  "user-service": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  "market-sim": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  "market-data": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  "market-data-adapters": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  "news-aggregator": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  analytics: new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  ems: new Set(["trader", "desk-head", "risk-manager", "compliance", "admin"]),
  oms: new Set(["trader", "desk-head", "risk-manager", "compliance", "admin"]),
  journal: new Set(["trader", "desk-head", "risk-manager", "compliance", "oncall", "admin"]),
  "limit-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "twap-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "pov-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "vwap-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "iceberg-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "sniper-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "arrival-price-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "momentum-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "algo-host": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "is-algo": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "feature-engine": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "signal-engine": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "recommendation-engine": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "scenario-engine": new Set(["trader", "desk-head", "risk-manager", "compliance", "admin"]),
  "llm-advisory": new Set(["trader", "desk-head", "risk-manager", "compliance", "admin"]),
  "llm-worker": new Set(["trader", "desk-head", "risk-manager", "admin"]),
  "dark-pool": new Set(["desk-head", "risk-manager", "compliance", "admin"]),
  "ccp-service": new Set(["desk-head", "risk-manager", "compliance", "admin"]),
  "rfq-service": new Set(["trader", "desk-head", "risk-manager", "compliance", "admin"]),
  "product-service": new Set([
    "viewer",
    "trader",
    "desk-head",
    "risk-manager",
    "compliance",
    "sales",
    "oncall",
    "admin",
    "external-client",
  ]),
  "fix-archive": new Set(["risk-manager", "compliance", "oncall", "admin"]),
  "fix-gateway": new Set(["risk-manager", "compliance", "oncall", "admin"]),
  "fix-exchange": new Set(["risk-manager", "compliance", "oncall", "admin"]),
  "kafka-relay": new Set(["risk-manager", "compliance", "oncall", "admin"]),
  observability: new Set(["risk-manager", "compliance", "oncall", "admin"]),
  replay: new Set(["risk-manager", "compliance", "oncall", "admin"]),
  "replay-service": new Set(["risk-manager", "compliance", "oncall", "admin"]),
  "risk-engine": new Set(["risk-manager", "compliance", "oncall", "admin"]),
};
// #endregion docs:svc-min-roles

const ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS ?? "http://localhost:5173,http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : null;
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
  if (allow) {
    headers["Access-Control-Allow-Origin"] = allow;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}

const RATE_LIMIT_ENABLED = (process.env.RATE_LIMIT_ENABLED ?? "true").toLowerCase() !== "false";

const ipLimiter = new RateLimiter({
  capacity: Number(process.env.RATE_LIMIT_IP_CAPACITY) || 60,
  refillPerSecond: Number(process.env.RATE_LIMIT_IP_REFILL) || 30,
});

const userLimiter = new RateLimiter({
  capacity: Number(process.env.RATE_LIMIT_USER_CAPACITY) || 240,
  refillPerSecond: Number(process.env.RATE_LIMIT_USER_REFILL) || 120,
});

// docs: /reference/api-gateway/
const PUBLIC_GUEST_TRADING = (process.env.PUBLIC_GUEST_TRADING ?? "false").toLowerCase() === "true";
const guestSubmitLimiter = new RateLimiter({
  capacity: Number(process.env.GUEST_SUBMIT_CAPACITY) || 10,
  refillPerSecond: Number(process.env.GUEST_SUBMIT_REFILL) || 1,
});

const RATE_LIMIT_BYPASS_PATHS = new Set(["/health", "/ready", "/services/status", "/metrics"]);

function isWebSocketUpgrade(req: Request): boolean {
  return req.headers.get("upgrade")?.toLowerCase() === "websocket";
}

const validateToken = makeValidateToken(USER_SERVICE_URL);

const CSRF_ENFORCE = (process.env.CSRF_ENFORCE ?? "true").toLowerCase() !== "false";

function isCsrfSafeMethod(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

// docs: /reference/api-gateway/
// #region docs:csrf-origin-fallback
function originIsAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin) return ALLOWED_ORIGINS.has(origin);
  const referer = req.headers.get("referer");
  if (!referer) {
    return true;
  }
  try {
    const refOrigin = new URL(referer).origin;
    return ALLOWED_ORIGINS.has(refOrigin);
  } catch {
    return false;
  }
}
// #endregion docs:csrf-origin-fallback

async function requireAuth(
  req: Request
): Promise<{ user: AuthenticatedUser; limits: UserLimits } | Response> {
  const url = new URL(req.url);
  const source = classifyRequestSource(req.headers.get("user-agent"));
  const token = getCookieToken(req);
  if (!token) {
    publishAccessEvent({
      action: "auth_failure",
      path: url.pathname,
      reason: "no session cookie",
      source,
    });
    return new Response(JSON.stringify({ error: "unauthenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json", ...corsHeaders(req) },
    });
  }
  // docs: /reference/api-gateway/
  if (CSRF_ENFORCE && !isCsrfSafeMethod(req.method) && !originIsAllowed(req)) {
    publishAccessEvent({
      action: "auth_failure",
      path: url.pathname,
      reason: `csrf, origin=${req.headers.get("origin") ?? "none"} method=${req.method}`,
      source,
    });
    return new Response(JSON.stringify({ error: "forbidden" }), {
      status: 403,
      headers: { "Content-Type": "application/json", ...corsHeaders(req) },
    });
  }
  const auth = await validateToken(token);
  if (!auth) {
    publishAccessEvent({
      action: "auth_failure",
      path: url.pathname,
      reason: "invalid or expired token",
      source,
    });
    return new Response(JSON.stringify({ error: "unauthenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json", ...corsHeaders(req) },
    });
  }
  if (RATE_LIMIT_ENABLED) {
    const userResult = userLimiter.consume(`user:${auth.user.id}`);
    if (!userResult.allowed) return rateLimitResponse(userResult.retryAfterMs);
  }
  publishAccessEvent({
    action: "http_request",
    userId: auth.user.id,
    userRole: auth.user.role,
    path: url.pathname,
    source,
  });
  return auth;
}

// docs: /reference/api-gateway/
const ACCESS_WARN_THROTTLE_MS = Number(process.env.ACCESS_WARN_THROTTLE_MS) || 1000;
const accessWarnState = new Map<string, ThrottleEntry>();

/** Publish a user.access event to the bus (best-effort, never throws). */
function publishAccessEvent(event: {
  action: string;
  userId?: string;
  userRole?: string;
  path?: string;
  reason?: string;
  orderId?: string;
  scope?: string;
  scopeValue?: string;
  source?: "loadgen";
}) {
  const enriched = { ...event, ts: Date.now() };
  producer?.send("user.access", enriched).catch(() => {});
  // docs: /reference/api-gateway/
  const isWarn = event.action === "auth_failure" || event.action === "ws_rate_limited";
  if (!isWarn) {
    logger.info("access_event", enriched);
    return;
  }
  const decision = decideAccessLog(
    accessWarnState,
    `${event.action}:${event.reason ?? ""}`,
    enriched.ts,
    ACCESS_WARN_THROTTLE_MS
  );
  if (!decision.shouldEmit) return;
  logger.warn(
    "access_event",
    decision.suppressedSince > 0
      ? { ...enriched, suppressedSince: decision.suppressedSince }
      : enriched
  );
}

const producer = await createProducer("gateway");

const ORDER_TOPICS = [
  "orders.new",
  "orders.submitted",
  "orders.routed",
  "orders.child",
  "orders.filled",
  "orders.expired",
  "orders.rejected",
  "orders.cancelled",
  "orders.resumed",
];

const ALERT_ROUTER_ENABLED = (process.env.ALERT_ROUTER_ENABLED ?? "true").toLowerCase() !== "false";
const alertRouter = createAlertRouter({ deliver: notifyOperators });
const serviceWatch = createServiceWatch(
  alertRouter,
  Number(process.env.ALERT_SERVICE_FAILURE_THRESHOLD) || 6,
  Number(process.env.ALERT_STARTUP_GRACE_MS) || 120_000
);
const rejectionWatch = createRejectionWatch(
  alertRouter,
  Number(process.env.ALERT_REJECTION_WINDOW_MS) || 60_000,
  Number(process.env.ALERT_REJECTION_THRESHOLD) || 10
);

const AUDIT_VERIFY_INTERVAL_MS = Number(process.env.ALERT_AUDIT_VERIFY_INTERVAL_MS) || 300_000;
const auditChainWatch = createAuditChainWatch(alertRouter, async () => {
  const res = await fetch(`${JOURNAL_URL}/audit/verify`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`audit verify returned ${res.status}`);
  return res.json();
});

const auditAnchorWatch = createAuditAnchorWatchFromEnv();

if (process.env.NTP_SERVER) {
  startClockMonitor({
    server: process.env.NTP_SERVER,
    record: (name, value, attributes) => recordGauge(name, value, { attributes }),
    onError: (err) => logger.warn("Clock sync query failed", { err }),
  });
}

function createAuditAnchorWatchFromEnv(): AuditAnchorWatch | null {
  const endpoint = process.env.MINIO_ENDPOINT;
  const accessKey = process.env.MINIO_ROOT_USER;
  const secretKey = process.env.MINIO_ROOT_PASSWORD;
  if (!endpoint || !accessKey || !secretKey) return null;
  const s3 = createS3Client({
    endpoint,
    accessKey,
    secretKey,
    bucket: process.env.AUDIT_ANCHOR_BUCKET ?? "audit-anchors",
  });
  return createAuditAnchorWatch({
    router: alertRouter,
    store: createS3AnchorStore(s3),
    fetchHead: async (atSeq) => {
      const query = atSeq === undefined ? "" : `?seq=${atSeq}`;
      const res = await fetch(`${JOURNAL_URL}/audit/head${query}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`audit head returned ${res.status}`);
      return res.json();
    },
    publish: (anchor) =>
      notifyOperators(`Audit chain anchor: sequence ${anchor.seq}, hash \`${anchor.hash}\``),
    publishIntervalMs: Number(process.env.AUDIT_ANCHOR_INTERVAL_MS) || undefined,
  });
}

function startAlertRouting(): void {
  if (!ALERT_ROUTER_ENABLED) return;
  setInterval(() => void auditChainWatch.check(), AUDIT_VERIFY_INTERVAL_MS);
  if (auditAnchorWatch) {
    setInterval(() => void auditAnchorWatch.check(), AUDIT_VERIFY_INTERVAL_MS);
  }
  createConsumer("gateway-alert-router", [
    "orders.kill.audit",
    "orders.resume.audit",
    "orders.rejected",
  ])
    .then((c) => {
      c.onMessage((topic, value) => {
        if (topic === "orders.rejected") rejectionWatch.record(value);
        else routeKillSwitchEvent(alertRouter, topic, value);
      });
    })
    .catch((err) => logger.warn("alert router consumer unavailable", { err }));
  setInterval(() => rejectionWatch.evaluate(), 15_000);
}

function startConsumers(): void {
  startAlertRouting();
  createConsumer("gateway-sessions", ["user.session"])
    .then((c) => {
      c.onMessage((_topic, value) => handleSessionEvent(value));
    })
    .catch((err) => logger.warn("session revocation consumer unavailable", { err }));
  let lastKafkaTick = 0;
  createConsumer("gateway-market", ["market.ticks"]).then((c) => {
    c.onMessage((_topic, value) => {
      lastKafkaTick = Date.now();
      broadcastAll({ event: "marketUpdate", data: value });
    });
  });
  const MARKET_SIM_WS = `ws://${process.env.MARKET_SIM_HOST ?? "localhost"}:${process.env.MARKET_SIM_PORT ?? "5000"}`;
  // docs: /reference/api-gateway/
  const connectWsFallback = () => {
    const ws = new WebSocket(MARKET_SIM_WS);
    ws.onmessage = (ev) => {
      if (Date.now() - lastKafkaTick < 3_000) return;
      try {
        const msg = JSON.parse(ev.data as string) as { event?: string; data?: unknown };
        if (msg.event === "marketData" || msg.event === "marketUpdate") {
          broadcastAll({ event: "marketUpdate", data: msg.data });
        }
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      setTimeout(connectWsFallback, 5_000);
    };
    ws.onerror = () => ws.close();
  };
  connectWsFallback();

  createConsumer("gateway-orders", ORDER_TOPICS).then((c) => {
    c.onMessage((topic, value) => {
      const v = value as { userId?: string; userRole?: string };
      if (v.userId) {
        broadcastToUser(v.userId, { event: "orderEvent", topic, data: value });
        // docs: /reference/api-gateway/
        if (v.userRole !== "compliance" && v.userRole !== "admin") {
          broadcastToRoles(["compliance", "admin"], { event: "orderEvent", topic, data: value });
        }
      } else {
        broadcastAll({ event: "orderEvent", topic, data: value });
      }
    });
  });

  createConsumer("gateway-algo", ["algo.heartbeat"]).then((c) => {
    c.onMessage((_topic, value) => {
      broadcastAll({ event: "algoHeartbeat", data: value });
    });
  });

  createConsumer("gateway-news", ["news.feed"]).then((c) => {
    c.onMessage((_topic, value) => {
      broadcastAll({ event: "newsUpdate", data: value });
    });
  });

  const pendingSignals = new Map<string, unknown>();
  let signalFlushTimer: number | null = null;
  createConsumer("gateway-signals", ["market.signals"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        const sig = value as { symbol: string };
        pendingSignals.set(sig.symbol, value);
        if (!signalFlushTimer) {
          signalFlushTimer = setTimeout(() => {
            for (const [, data] of pendingSignals) {
              broadcastAll({ event: "signalUpdate", data });
            }
            pendingSignals.clear();
            signalFlushTimer = null;
          }, 500) as unknown as number;
        }
      });
    })
    .catch(() => {});

  const pendingFeatures = new Map<string, unknown>();
  let featureFlushTimer: number | null = null;
  createConsumer("gateway-features", ["market.features"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        const fv = value as { symbol: string };
        pendingFeatures.set(fv.symbol, value);
        if (!featureFlushTimer) {
          featureFlushTimer = setTimeout(() => {
            for (const [, data] of pendingFeatures) {
              broadcastAll({ event: "featureUpdate", data });
            }
            pendingFeatures.clear();
            featureFlushTimer = null;
          }, 500) as unknown as number;
        }
      });
    })
    .catch(() => {});

  createConsumer("gateway-recommendations", ["market.recommendations"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        broadcastAll({ event: "recommendationUpdate", data: value });
      });
    })
    .catch(() => {});

  createConsumer("gateway-advisory", ["llm.advisory.ready"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        broadcastAll({ event: "advisoryUpdate", data: value });
      });
    })
    .catch(() => {});

  createConsumer("gateway-llm-state", ["llm.state.update"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        broadcastAll({ event: "llmStateUpdate", data: value });
      });
    })
    .catch(() => {});

  createConsumer("gateway-rfq", ["rfq.quote.update", "rfq.executed", "rfq.sellside.update"])
    .then((c) => {
      c.onMessage((topic, value) => {
        const v = value as { userId?: string };
        if (v.userId) {
          broadcastToUser(v.userId, { event: "rfqUpdate", topic, data: value });
        }
        const sv = value as { clientUserId?: string; salesUserId?: string };
        if (sv.clientUserId)
          broadcastToUser(sv.clientUserId, { event: "rfqSellSideUpdate", data: value });
        if (sv.salesUserId)
          broadcastToUser(sv.salesUserId, { event: "rfqSellSideUpdate", data: value });
      });
    })
    .catch(() => {});

  createConsumer("gateway-dark", ["dark.execution"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        const v = value as { buyUserId?: string; sellUserId?: string };
        if (v.buyUserId)
          broadcastToUser(v.buyUserId, {
            event: "orderEvent",
            topic: "dark.execution",
            data: value,
          });
        if (v.sellUserId && v.sellUserId !== v.buyUserId) {
          broadcastToUser(v.sellUserId, {
            event: "orderEvent",
            topic: "dark.execution",
            data: value,
          });
        }
      });
    })
    .catch(() => {});

  createConsumer("gateway-risk-breaker", ["risk.breaker"])
    .then((c) => {
      c.onMessage((_topic, value) => {
        broadcastAll({ event: "riskBreaker", data: value });
      });
    })
    .catch(() => {});

  createConsumer("gateway-ccp", [
    "ccp.novation",
    "ccp.margin",
    "ccp.settlement.queued",
    "ccp.settlement.complete",
  ])
    .then((c) => {
      c.onMessage((topic, value) => {
        const v = value as { userId?: string };
        if (v.userId) {
          broadcastToUser(v.userId, { event: "ccpEvent", topic, data: value });
        } else {
          broadcastToRoles(["compliance", "admin"], { event: "ccpEvent", topic, data: value });
        }
      });
    })
    .catch(() => {});
}

await startConsumers();

// docs: /reference/api-gateway/
const HEALTH_REFRESH_MS = 5_000;

let upgradeInProgress = process.env.UPGRADE_IN_PROGRESS === "true";
let upgradeMessage: string | null = process.env.UPGRADE_MESSAGE ?? null;

let cachedEntries: ServiceStatusEntry[] | null = null;
let cachedHealth: Record<string, boolean> | null = null;
let cachedCheckedAt = 0;

interface DataDepthSummary {
  totalSymbols: number;
  avgDays: number;
  minDays: number;
  queriedAt: number;
}

let cachedDataDepth: DataDepthSummary | null = null;

async function refreshDataDepth(): Promise<void> {
  try {
    const res = await fetch(`${JOURNAL_URL}/data-depth`, { signal: AbortSignal.timeout(5_000) });
    if (res.ok) {
      const data = await res.json();
      cachedDataDepth = {
        totalSymbols: data.totalSymbols,
        avgDays: data.avgDays,
        minDays: data.minDays,
        queriedAt: data.queriedAt,
      };
    }
  } catch {
    /* non-critical */
  }
}

const HEALTH_PROBE_TARGETS: ProbeTarget[] = SERVICE_REGISTRY.flatMap((spec) => {
  const base = Object.hasOwn(SVC_PROXY, spec.composeName) ? SVC_PROXY[spec.composeName] : undefined;
  return base
    ? [{ spec, url: `${base}${resolveInfraHealthPath(spec.composeName, "/health")}` }]
    : [];
});

async function refreshHealthAndRecord(): Promise<void> {
  const entries = await pollServices(HEALTH_PROBE_TARGETS, 8_000);
  const flags = toHealthFlags(entries);
  cachedEntries = entries;
  cachedCheckedAt = Date.now();
  if (ALERT_ROUTER_ENABLED) serviceWatch.observe(entries);
  cachedHealth = { ...flags, bus: flags.kafkaRelay, observability: flags.kafkaRelay };
  const up = Object.values(flags).filter(Boolean).length;
  platformStats.recordServiceSnapshot(up, entries.length);
}

refreshHealthAndRecord();
refreshDataDepth();
setInterval(refreshHealthAndRecord, HEALTH_REFRESH_MS);
setInterval(refreshDataDepth, 30_000);

platformStats.setDeploySha(VERSION);

function resolveDailySummaryHourUtc(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 23) return 9;
  return n;
}

startDailySummary({
  version: VERSION,
  environment: process.env.VETA_ENV ?? "dev",
  startedAt: STARTED_AT,
  getStats: () => platformStats.snapshot(),
  getServices: () => (cachedEntries ? toHealthFlags(cachedEntries) : null),
  hourUtc: resolveDailySummaryHourUtc(process.env.DISCORD_DAILY_SUMMARY_HOUR_UTC),
  sender: sendDailySummary,
});

const publishAudit = makeAuditPublisher(producer);

const gatewayContext: GatewayContext = {
  requireAuth,
  producer,
  publishAccessEvent,
  urls: {
    marketSim: MARKET_SIM_URL,
    journal: JOURNAL_URL,
    userService: USER_SERVICE_URL,
    analytics: ANALYTICS_URL,
    marketData: MARKET_DATA_URL,
    marketDataAdapters: MARKET_DATA_ADAPTERS_URL,
    llmAdvisory: LLM_ADVISORY_URL,
    newsAggregator: NEWS_AGGREGATOR_URL,
    rfqService: RFQ_SERVICE_URL,
    ccpService: CCP_SERVICE_URL,
    darkPool: DARK_POOL_URL,
    productService: PRODUCT_SERVICE_URL,
    recommendationEngine: RECOMMENDATION_ENGINE_URL,
    scenarioEngine: SCENARIO_ENGINE_URL,
    signalEngine: SIGNAL_ENGINE_URL,
    featureEngine: FEATURE_ENGINE_URL,
    fixArchive: FIX_ARCHIVE_URL,
    fixGateway: FIX_GATEWAY_URL,
    kafkaRelay: KAFKA_RELAY_URL,
    emsUrl: EMS_URL,
    omsUrl: OMS_URL,
    riskEngine: RISK_ENGINE_URL,
    replay: REPLAY_URL,
  },
  loadAgent: makeLoadAgent(),
  guestSubmitLimiter,
  publicGuestTradingEnabled: PUBLIC_GUEST_TRADING,
};

function makeLoadAgent(): LoadAgent {
  const refPrices = createRefPriceCache(MARKET_SIM_URL);
  return new LoadAgent({
    producer,
    refPriceFor: refPrices.refPriceFor,
    publishAccessEvent,
  });
}

serveFetch({ port: PORT }, async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (RATE_LIMIT_ENABLED && !RATE_LIMIT_BYPASS_PATHS.has(path) && !isWebSocketUpgrade(req)) {
    const ipResult = ipLimiter.consume(`ip:${clientIp(req)}`);
    if (!ipResult.allowed) return rateLimitResponse(ipResult.retryAfterMs);
  }

  if (path === "/health" && req.method === "GET") {
    return handleHealth(VERSION);
  }

  if (path === "/features" && req.method === "GET") {
    const auth = await requireAuth(req);
    if (isResponse(auth)) return auth;
    return new Response(
      JSON.stringify({ quickTradeAi: process.env.QUICK_TRADE_LLM_ENABLED === "true" }),
      { status: 200, headers: { "Content-Type": "application/json", ...corsHeaders(req) } }
    );
  }

  if (path === "/platform-status" && req.method === "GET") {
    const tokenCookie = getCookieToken(req);
    const auth = tokenCookie ? await validateToken(tokenCookie) : null;
    if (!auth || (auth.user.role !== "admin" && auth.user.role !== "oncall")) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    return new Response(
      JSON.stringify({
        version: VERSION,
        environment: process.env.VETA_ENV ?? "dev",
        startedAt: STARTED_AT,
        uptimeMs: Date.now() - STARTED_AT,
        services: cachedEntries ? toHealthFlags(cachedEntries) : {},
        stats: platformStats.snapshot(),
        ticketing: getTicketingHealth(),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      }
    );
  }

  if (path === "/services/status" && req.method === "GET") {
    if (!cachedEntries) {
      return new Response(JSON.stringify({ error: "status not yet available" }), {
        status: 503,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    const tokenCookie = getCookieToken(req);
    const isAuthed = tokenCookie ? (await validateToken(tokenCookie)) !== null : false;
    const status = buildServicesStatus(VERSION, cachedEntries, cachedCheckedAt);
    const body = isAuthed ? status : withoutMeta(status);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders(req) },
    });
  }

  if (path === "/ready" && req.method === "GET") {
    const h = cachedHealth;
    // docs: /reference/api-gateway/
    const tokenCookie = getCookieToken(req);
    const isAuthed = tokenCookie ? (await validateToken(tokenCookie)) !== null : false;

    if (!h) {
      return new Response(JSON.stringify({ ready: false, startedAt: STARTED_AT }), {
        status: 503,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    const ready = h.marketSim && h.ems && h.oms && h.journal && h.userService;
    if (!isAuthed) {
      return new Response(JSON.stringify({ ready, startedAt: STARTED_AT }), {
        status: ready ? 200 : 503,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    return new Response(
      JSON.stringify({
        ready,
        startedAt: STARTED_AT,
        producerReady: producer.isReady(),
        services: {
          marketSim: h.marketSim,
          ems: h.ems,
          oms: h.oms,
          journal: h.journal,
          userService: h.userService,
          bus: h.bus,
          fixArchive: h.fixArchive,
          fixGateway: h.fixGateway,
          observability: h.observability,
          limitAlgo: h.limitAlgo,
          twapAlgo: h.twapAlgo,
          povAlgo: h.povAlgo,
          vwapAlgo: h.vwapAlgo,
          icebergAlgo: h.icebergAlgo,
          sniperAlgo: h.sniperAlgo,
          arrivalPriceAlgo: h.arrivalPriceAlgo,
          momentumAlgo: h.momentumAlgo,
          algoHost: h.algoHost,
          isAlgo: h.isAlgo,
          darkPool: h.darkPool,
          ccpService: h.ccpService,
          rfqService: h.rfqService,
          productService: h.productService,
          analytics: h.analytics,
          marketData: h.marketData,
          featureEngine: h.featureEngine,
          signalEngine: h.signalEngine,
          recommendationEngine: h.recommendationEngine,
          scenarioEngine: h.scenarioEngine,
          newsAggregator: h.newsAggregator,
          llmAdvisory: h.llmAdvisory,
        },
        dataDepth: cachedDataDepth,
        upgradeInProgress,
        upgradeMessage,
      }),
      {
        status: ready ? 200 : 503,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      }
    );
  }

  if (path === "/system" && req.method === "GET") {
    const auth = await requireAuth(req);
    if (isResponse(auth)) return auth;
    return handleSystemStatus();
  }

  if (path === "/upgrade-status" && req.method === "PUT") {
    const auth = await requireAuth(req);
    if (isResponse(auth)) return auth;
    if (auth.user.role !== "admin") {
      return new Response(JSON.stringify({ error: "admin role required" }), {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    let body: { inProgress: boolean; message?: string };
    try {
      body = (await req.json()) as { inProgress: boolean; message?: string };
    } catch {
      return new Response(JSON.stringify({ error: "invalid json" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    if (typeof body.inProgress !== "boolean") {
      return new Response(JSON.stringify({ error: "inProgress must be boolean" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    if (body.message !== undefined && typeof body.message !== "string") {
      return new Response(JSON.stringify({ error: "message must be string" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    const MAX_MESSAGE_LEN = 280;
    if (body.message && body.message.length > MAX_MESSAGE_LEN) {
      return new Response(JSON.stringify({ error: `message exceeds ${MAX_MESSAGE_LEN} chars` }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
    upgradeInProgress = body.inProgress;
    upgradeMessage = body.message ?? null;
    publishAudit(buildAuditEvent(auth, "upgrade_status_update", req.method, path, 200));
    broadcastAll({
      event: "upgradeStatus",
      data: { inProgress: upgradeInProgress, message: upgradeMessage },
    });
    return new Response(
      JSON.stringify({ inProgress: upgradeInProgress, message: upgradeMessage }),
      {
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      }
    );
  }

  if (path === "/ws/market-sim") {
    return makeMarketSimWsProxy(req, Number(process.env.MARKET_SIM_PORT ?? "5000"));
  }

  const routeResponse = await runWithAudit(req, path, gatewayContext, publishAudit, async (ctx) => {
    const wsResponse = await handleWebSocketRoute(req, path, ctx, { validateToken });
    if (wsResponse) return wsResponse;

    const proxiedResponse = await handleProxiedOrRatesRoutes(req, path, ctx);
    if (proxiedResponse) return proxiedResponse;

    const alertsResponse = await handleAlertsRoute(req, path, ctx);
    if (alertsResponse) return alertsResponse;

    const analyticsResponse = await handleAnalyticsRoute(req, path, ctx);
    if (analyticsResponse) return analyticsResponse;

    const adminResponse = await handleAdminRoute(req, path, ctx);
    if (adminResponse) return adminResponse;

    const logsResponse = await handleLogsRoute(req, path, ctx);
    if (logsResponse) return logsResponse;

    const telemetryResponse = await handleTelemetryRoute(req, path, ctx);
    if (telemetryResponse) return telemetryResponse;

    const bugReportResponse = await handleBugReportRoute(req, path, ctx);
    if (bugReportResponse) return bugReportResponse;

    const ticketAttachmentsResponse = await handleTicketAttachmentsRoute(req, path, ctx);
    if (ticketAttachmentsResponse) return ticketAttachmentsResponse;

    const loadgenAnnounceResponse = await handleLoadgenAnnounceRoute(req, path, ctx);
    if (loadgenAnnounceResponse) return loadgenAnnounceResponse;

    const scenariosResponse = await handleScenariosRoute(req, path, ctx);
    if (scenariosResponse) return scenariosResponse;

    const complianceResponse = await handleComplianceRoute(req, path, ctx);
    if (complianceResponse) return complianceResponse;

    return null;
  });
  if (routeResponse) return routeResponse;

  if (path.startsWith("/api/gateway/")) {
    const stripped = path.slice("/api/gateway".length);
    const targetUrl = `http://localhost:${PORT}${stripped}${url.search}`;
    try {
      const fwdHeaders: Record<string, string> = {};
      const cookie = req.headers.get("cookie");
      if (cookie) fwdHeaders.cookie = cookie;
      const ct = req.headers.get("content-type");
      if (ct) fwdHeaders["content-type"] = ct;
      const fetchInit: RequestInit = {
        method: req.method,
        headers: fwdHeaders,
        signal: AbortSignal.timeout(15_000),
      };
      if (req.method !== "GET" && req.method !== "HEAD") fetchInit.body = await req.text();
      const res = await fetch(targetUrl, fetchInit);
      const resBody = await res.arrayBuffer();
      const resHeaders: Record<string, string> = {
        "Content-Type": res.headers.get("Content-Type") ?? "application/json",
        ...corsHeaders(req),
      };
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) resHeaders["Set-Cookie"] = setCookie;
      return new Response(resBody, { status: res.status, headers: resHeaders });
    } catch (err) {
      return new Response(JSON.stringify({ error: (err as Error).message }), {
        status: 502,
        headers: { "Content-Type": "application/json", ...corsHeaders(req) },
      });
    }
  }

  const svcMatch = path.match(/^\/api\/([^/]+)(\/.*)?$/);
  if (svcMatch) {
    const svcName = svcMatch[1];
    const svcPath = svcMatch[2] ?? "/";
    const target = Object.hasOwn(SVC_PROXY, svcName) ? SVC_PROXY[svcName] : undefined;
    if (target) {
      // docs: /reference/api-gateway/
      const PROXY_PUBLIC =
        (svcName === "user-service" &&
          (svcPath.startsWith("/oauth/") ||
            svcPath.startsWith("/auth/") ||
            svcPath === "/personas")) ||
        svcPath === "/health" ||
        (svcName === "kafka-relay" && svcPath === "/events/batch" && req.method === "POST");
      let proxyActor: AuthResult | null = null;
      if (!PROXY_PUBLIC) {
        const auth = await requireAuth(req);
        if (isResponse(auth)) return auth;
        proxyActor = auth;
        const ownPositionsMatch =
          svcName === "risk-engine" ? svcPath.match(/^\/positions\/([^/]+)$/) : null;
        const isNewsSourceMutation =
          svcName === "news-aggregator" &&
          (svcPath === "/sources" || /^\/sources\/[^/]+(\/|$)/.test(svcPath)) &&
          (req.method === "POST" || req.method === "PUT" || req.method === "DELETE");
        const allowedRoles =
          svcName === "market-sim" && svcPath.startsWith("/admin/")
            ? new Set(["admin"])
            : svcName === "journal" && svcPath.startsWith("/reports")
              ? new Set<string>()
              : svcName === "journal" && svcPath.startsWith("/audit")
                ? new Set(["admin", "compliance"])
                : isNewsSourceMutation
                  ? new Set(["admin"])
                  : (SVC_MIN_ROLES[svcName] ?? new Set(["admin"]));
        const isOwnPositions =
          ownPositionsMatch !== null && decodePathSegment(ownPositionsMatch[1]) === auth.user.id;
        const isRecordingParticipantRoute =
          (svcName === "replay" || svcName === "replay-service") &&
          ((svcPath === "/config" && req.method === "GET") ||
            (svcPath === "/sessions" && req.method === "POST") ||
            (/^\/sessions\/[^/]+\/end$/.test(svcPath) && req.method === "PUT") ||
            (/^\/sessions\/[^/]+\/chunks$/.test(svcPath) && req.method === "POST"));
        if (!allowedRoles.has(auth.user.role) && !isOwnPositions && !isRecordingParticipantRoute) {
          publishAccessEvent({
            action: "auth_failure",
            userId: auth.user.id,
            userRole: auth.user.role,
            path: url.pathname,
            reason: `role ${auth.user.role} not permitted for /api/${svcName}`,
          });
          return new Response(JSON.stringify({ error: "forbidden" }), {
            status: 403,
            headers: { "Content-Type": "application/json", ...corsHeaders(req) },
          });
        }
      }
      const targetUrl = `${target}${resolveInfraHealthPath(svcName, svcPath)}${url.search}`;
      const tier = SVC_SPEC_BY_COMPOSE_NAME.get(svcName)?.tier ?? 0;
      const auditedProxy = async (call: () => Promise<Response>): Promise<Response> => {
        const res = await call();
        const action = classifyPrivileged(req.method, path);
        if (action && proxyActor && res.status < 400) {
          publishAudit(buildAuditEvent(proxyActor, action, req.method, path, res.status));
        }
        return res;
      };
      if (req.method === "GET" || req.method === "DELETE") {
        const call = () => proxyGet(targetUrl, req);
        return tier >= 1
          ? proxyWithWake(svcName, call, req, SVC_SPEC_BY_COMPOSE_NAME, corsHeaders)
          : call();
      }
      if (req.method === "POST" || req.method === "PUT") {
        const postTimeoutMs = LONG_RUNNING_POSTS.has(`${svcName}${svcPath}`)
          ? LONG_POST_TIMEOUT_MS
          : undefined;
        const proxyFn =
          req.method === "POST"
            ? (url: string, r: Request, body?: string) => proxyPost(url, r, body, postTimeoutMs)
            : proxyPut;
        if (tier < 1) return auditedProxy(() => proxyFn(targetUrl, req));
        // req.text() can only be called once, but a wake retry calls proxyFn twice.
        const presetBody = await req.text();
        const call = () => proxyFn(targetUrl, req, presetBody);
        return auditedProxy(() =>
          proxyWithWake(svcName, call, req, SVC_SPEC_BY_COMPOSE_NAME, corsHeaders)
        );
      }
    }
  }

  const frontendDist = process.env.FRONTEND_DIST;
  if (frontendDist && req.method === "GET") {
    const res = await serveDir(req, { fsRoot: frontendDist, quiet: true });
    if (res.status !== 404) return res;
    if (!path.startsWith("/assets/")) {
      return serveDir(new Request(new URL("/index.html", req.url)), {
        fsRoot: frontendDist,
        quiet: true,
      });
    }
    return res;
  }

  return new Response("Not Found", { status: 404, headers: corsHeaders(req) });
});

logger.info(`API Gateway running on port ${PORT}`);
