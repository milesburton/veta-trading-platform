import "#veta/bootstrap";
/**
 * Algo host: runs every plugin strategy (ADR 0019) in one service.
 *
 * Consumes "orders.routed" for every strategy in the plugin catalogue, validates the order's
 * parameters against it, and evaluates each working order on a short timer. The plugin
 * decides; the host reads fill progress from the journal, keeps one child in flight, caps
 * children to visible depth and the parent's limit, publishes "orders.child" and the
 * heartbeats, and expires the order. See ADR 0019.
 */
import {
  checkPluginParams,
  isPluginStrategy,
  needsLimitPrice,
  PLUGIN_ALGO_CATALOGUE,
  type ParamCheck,
} from "#veta/algo-catalogue";
import { logger } from "#veta/logger";
import { createMarketSimClient } from "#veta/market-client";
import { createProducer, createTypedConsumer } from "#veta/messaging";
import type { RoutedOrder } from "#veta/schemas/orders";
import { RoutedOrderSchema } from "#veta/schemas/orders";
import { sendChildOrder } from "./child-order.ts";
import { armAlgoIdleExit, serveAlgoHealth } from "./common-http.ts";
import { depthSliceCap } from "./depth-cap.ts";
import {
  completeHeartbeat,
  createProgressReader,
  type EndReason,
  expiredEvent,
  type OrderProgress,
  journalBaseUrl,
} from "./fill-progress.ts";
import {
  type LegChild,
  type LegPlugin,
  type LegRuntime,
  legStep,
  startLegRuntime,
} from "./host/legs.ts";
import { marketContextFor, type Quote, quoteFor, type WorkingOrder } from "./host/plugin.ts";
import type { AlgoPlugin } from "./host/plugin.ts";
import { type HostPlugin, isLegPlugin, isQuotingPlugin, PLUGINS } from "./host/plugins/index.ts";
import {
  inventoryOf,
  pnlOf,
  type QuoteRuntime,
  type QuotingPlugin,
  quoteStep,
  startQuoteRuntime,
} from "./host/quoting.ts";
import {
  type AdapterEventMessage,
  createCandleReader,
  MarketAdapterEventSchema,
  type NewsEventMessage,
  NewsEventSchema,
  recordAdapterEvent,
  recordNewsEvent,
} from "./host/signal-feeds.ts";
import { createSignalStore, minutesMs, pointsFromCandles } from "./host/signals.ts";
import { type ChildPlan, type OrderRuntime, startRuntime, step } from "./host/step.ts";

const PORT = Number(process.env.ALGO_HOST_PORT) || 5044;
const MARKET_SIM_PORT = Number(process.env.MARKET_SIM_PORT) || 5000;
const MARKET_SIM_HOST = process.env.MARKET_SIM_HOST || "localhost";
const TICK_MS = Number(process.env.ALGO_HOST_TICK_MS) || 500;
const IDLE_TIMEOUT_MS = Number(process.env.ALGO_HOST_IDLE_TIMEOUT_SECONDS ?? "300") * 1_000;
const VERSION = process.env.COMMIT_SHA || "dev";

const SIGNAL_SAMPLE_MS = Number(process.env.ALGO_HOST_SIGNAL_SAMPLE_MS) || 5_000;
const SIGNAL_RETAIN_MINUTES = Number(process.env.ALGO_HOST_SIGNAL_RETAIN_MINUTES) || 150;

const marketClient = createMarketSimClient(MARKET_SIM_HOST, MARKET_SIM_PORT);
// Price history for the signal plugins builds up from start-up, so a signal order placed soon
// after the host starts waits until there is enough of it.
const signals = createSignalStore({
  sampleMs: SIGNAL_SAMPLE_MS,
  retainMs: minutesMs(SIGNAL_RETAIN_MINUTES),
});
marketClient.onTick((tick) => signals.recordTick(tick, Date.now()));
marketClient.start();

// The host forgets its history when it hibernates, so the first signal order for an asset
// back-fills it from the journal's one-minute candles. A failed read is retried next order.
const readCandles = createCandleReader(journalBaseUrl());
const seededAssets = new Set<string>();
async function warmUp(asset: string): Promise<void> {
  if (seededAssets.has(asset)) return;
  seededAssets.add(asset);
  const candles = await readCandles(asset, SIGNAL_RETAIN_MINUTES);
  if (candles.length === 0) {
    seededAssets.delete(asset);
    return;
  }
  const now = Date.now();
  signals.seed(asset, pointsFromCandles(candles, now, marketClient.getLatest().marketMinute), now);
  logger.info(`Seeded ${asset} price history from ${candles.length} candles`);
}

const producer = await createProducer("algo-host").catch((err) => {
  logger.warn("Redpanda unavailable, orders will not be published", { err });
  return null;
});

const readProgress = createProgressReader(journalBaseUrl());
/**
 * A working order: sliced one child at a time, quoted on both sides (ADR 0020) or worked as
 * linked legs (ADR 0021).
 */
type Working =
  | {
      readonly kind: "slicing";
      readonly plugin: AlgoPlugin<unknown>;
      readonly runtime: OrderRuntime;
    }
  | {
      readonly kind: "quoting";
      readonly plugin: QuotingPlugin<unknown>;
      readonly runtime: QuoteRuntime;
    }
  | { readonly kind: "legs"; readonly plugin: LegPlugin<unknown>; readonly runtime: LegRuntime };
const working = new Map<string, Working>();
const evaluating = new Set<string>();
const idleExit = armAlgoIdleExit(IDLE_TIMEOUT_MS, () => working.size === 0, "algo-host");

const heartbeat = (payload: Record<string, unknown>) =>
  producer?.send("algo.heartbeat", { ...payload, ts: Date.now() }).catch(() => {});

function workingOrderFrom(order: RoutedOrder, now: number): WorkingOrder | null {
  const strategy = (order.strategy ?? "").toUpperCase();
  if (!isPluginStrategy(strategy)) return null;
  return {
    orderId: order.orderId,
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    strategy,
    asset: order.asset,
    side: order.side,
    quantity: order.quantity,
    limitPrice: order.limitPrice,
    receivedAt: now,
    // Routed orders carry their time to live in seconds, as for the other algos.
    expiresAt: now + Number(order.expiresAt ?? 300) * 1_000,
  };
}

/** The order's parameters, checked against the catalogue, and its limit price if it needs one. */
function checkOrder(workingOrder: WorkingOrder, order: RoutedOrder): ParamCheck {
  if (needsLimitPrice(workingOrder.strategy) && workingOrder.limitPrice === undefined) {
    return { ok: false, errors: [`${workingOrder.strategy} needs a limit price`] };
  }
  return checkPluginParams(workingOrder.strategy, order.algoParams ?? {});
}

function startWorking(
  order: WorkingOrder,
  params: ParamCheck & { ok: true },
  plugin: HostPlugin,
  quote: Quote
): Working {
  if (isQuotingPlugin(plugin)) {
    return { kind: "quoting", plugin, runtime: startQuoteRuntime(order, params.values, plugin) };
  }
  if (isLegPlugin(plugin)) {
    return { kind: "legs", plugin, runtime: startLegRuntime(order, params.values, plugin) };
  }
  return { kind: "slicing", plugin, runtime: startRuntime(order, params.values, plugin, quote) };
}

async function accept(order: RoutedOrder): Promise<void> {
  const now = Date.now();
  const workingOrder = workingOrderFrom(order, now);
  if (!workingOrder || working.has(order.orderId)) return;
  idleExit.touch();

  const check = checkOrder(workingOrder, order);
  if (!check.ok) {
    logger.warn(`Rejected ${order.orderId}: ${check.errors.join("; ")}`);
    await producer
      ?.send("orders.expired", expiredEvent(workingOrder, workingOrder.strategy, null, now))
      .catch(() => {});
    return;
  }

  if (PLUGIN_ALGO_CATALOGUE[workingOrder.strategy].family === "signal") {
    warmUp(order.asset).catch((err) => logger.warn(`Warm-up failed for ${order.asset}`, { err }));
  }

  const quote = quoteFor(marketClient.getLatest(), order.asset) ?? { bid: 0, ask: 0, mid: 0 };
  working.set(
    order.orderId,
    startWorking(workingOrder, check, PLUGINS[workingOrder.strategy], quote)
  );
  logger.info(
    `Started ${workingOrder.strategy} ${order.orderId}: ${order.quantity} ${order.asset}`
  );
  await heartbeat({
    algo: workingOrder.strategy,
    orderId: order.orderId,
    event: "start",
    asset: order.asset,
    quantity: order.quantity,
  });
}

function evaluateWorking(current: Working, progress: OrderProgress | null): Promise<void> {
  if (current.kind === "quoting") return evaluateQuoting(current.runtime, current.plugin, progress);
  if (current.kind === "legs") return evaluateLegs(current.runtime, current.plugin, progress);
  return evaluateSlicing(current.runtime, current.plugin, progress);
}

async function evaluate(orderId: string): Promise<void> {
  if (!working.has(orderId)) return;
  const progress = await readProgress(orderId);
  const current = working.get(orderId);
  if (current) await evaluateWorking(current, progress);
}

/** A dark probe goes to DARK1 with its own expiry and minimum execution size. */
const darkFields = (dark: ChildPlan["dark"]) =>
  dark
    ? {
        marketType: "dark" as const,
        venue: "DARK1",
        expiresAt: dark.expiresAt,
        minQty: dark.minQty,
      }
    : {};

async function evaluateSlicing(
  current: OrderRuntime,
  plugin: AlgoPlugin<unknown>,
  progress: OrderProgress | null
): Promise<void> {
  const { order } = current;
  const orderId = order.orderId;
  const tick = marketClient.getLatest();
  const now = Date.now();
  const result = step(
    current,
    plugin,
    progress,
    quoteFor(tick, order.asset),
    depthSliceCap(tick, order.asset),
    now,
    marketContextFor(tick, order.asset),
    signals.contextFor(order.asset, now)
  );

  if (result.kind === "complete") {
    working.delete(orderId);
    logger.info(`Complete ${orderId}: filled=${result.progress.filledQty}`);
    await producer
      ?.send("algo.heartbeat", completeHeartbeat(order, order.strategy, result.progress, now))
      .catch(() => {});
    return;
  }
  if (result.kind === "expired") {
    working.delete(orderId);
    logger.info(`Expired ${orderId}: filled=${result.progress?.filledQty ?? "unknown"}`);
    await producer
      ?.send("orders.expired", expiredEvent(order, order.strategy, result.progress, now))
      .catch(() => {});
    return;
  }

  working.set(orderId, { kind: "slicing", plugin, runtime: result.runtime });
  const child = result.child;
  if (!child) return;

  const marketPrice = tick.prices[order.asset];
  await sendChildOrder(producer, {
    childId: child.childId,
    parentOrderId: orderId,
    clientOrderId: order.clientOrderId,
    userId: order.userId,
    algo: order.strategy,
    asset: order.asset,
    side: order.side,
    quantity: child.quantity,
    limitPrice: child.limitPrice,
    marketPrice: marketPrice && marketPrice > 0 ? marketPrice : undefined,
    sliceIndex: child.sliceIndex,
    ...darkFields(child.dark),
    ts: now,
  });
  logger.info(
    `${order.strategy} ${orderId} child ${child.childId}: ${child.quantity} @ ${child.limitPrice ?? "mkt"}`
  );
  await heartbeat({ algo: order.strategy, orderId, asset: order.asset, event: "slice" });
}

async function evaluateQuoting(
  current: QuoteRuntime,
  plugin: QuotingPlugin<unknown>,
  progress: OrderProgress | null
): Promise<void> {
  const { order } = current;
  const orderId = order.orderId;
  const tick = marketClient.getLatest();
  const now = Date.now();
  const quote = quoteFor(tick, order.asset);
  const result = quoteStep(
    current,
    plugin,
    progress,
    quote,
    now,
    marketContextFor(tick, order.asset)
  );

  if (result.kind === "expired" || result.kind === "stopped") {
    working.delete(orderId);
    const summary = progress
      ? ` inventory=${inventoryOf(progress)} pnl=${pnlOf(progress, quote?.mid ?? 0).toFixed(2)}`
      : "";
    logger.info(
      `${result.kind === "stopped" ? `Stopped (${result.reason})` : "Expired"} ${orderId}:${summary}`
    );
    await producer
      ?.send("orders.expired", expiredEvent(order, order.strategy, progress, now))
      .catch(() => {});
    return;
  }

  working.set(orderId, { kind: "quoting", plugin, runtime: result.runtime });
  for (const child of result.children) {
    await sendChildOrder(producer, {
      childId: child.childId,
      parentOrderId: orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      algo: order.strategy,
      asset: order.asset,
      side: child.side,
      quantity: child.quantity,
      limitPrice: child.limitPrice,
      expiresAt: child.expiresAt,
      marketPrice: quote?.mid,
      ts: now,
    });
    logger.info(
      `${order.strategy} ${orderId} quote ${child.childId}: ${child.side} ${child.quantity} @ ${child.limitPrice}`
    );
  }
  if (result.children.length > 0) {
    await heartbeat({ algo: order.strategy, orderId, asset: order.asset, event: "quote" });
  }
}

/** Quotes for every asset a linked-leg order may trade, leaving out assets with no price. */
function quotesFor(assets: readonly string[]): Record<string, Quote> {
  const tick = marketClient.getLatest();
  return Object.fromEntries(
    assets.flatMap((asset) => {
      const quote = quoteFor(tick, asset);
      return quote ? [[asset, quote]] : [];
    })
  );
}

async function endLegs(
  order: WorkingOrder,
  progress: OrderProgress | null,
  end: { readonly reason?: EndReason; readonly note: string },
  now: number
): Promise<void> {
  working.delete(order.orderId);
  logger.info(`${end.note} ${order.orderId}: filled=${progress?.filledQty ?? "unknown"}`);
  await producer
    ?.send("orders.expired", expiredEvent(order, order.strategy, progress, now, end.reason))
    .catch(() => {});
}

async function evaluateLegs(
  current: LegRuntime,
  plugin: LegPlugin<unknown>,
  progress: OrderProgress | null
): Promise<void> {
  const { order } = current;
  const tick = marketClient.getLatest();
  const now = Date.now();
  const result = legStep(
    current,
    plugin,
    progress,
    quotesFor(plugin.assets(order, current.params)),
    (asset, participation) => depthSliceCap(tick, asset, participation),
    now
  );
  if (result.kind === "expired") return endLegs(order, progress, { note: "Expired" }, now);
  if (result.kind === "ended") {
    return endLegs(order, progress, { reason: result.reason, note: `Ended (${result.note})` }, now);
  }

  working.set(order.orderId, { kind: "legs", plugin, runtime: result.runtime });
  await publishLegChildren(order, result.children, tick.prices, now);
}

const positivePrice = (price: number | undefined): number | undefined =>
  price && price > 0 ? price : undefined;

async function publishLegChildren(
  order: WorkingOrder,
  children: readonly LegChild[],
  prices: Readonly<Record<string, number>>,
  now: number
): Promise<void> {
  for (const child of children) {
    await sendChildOrder(producer, {
      childId: child.childId,
      parentOrderId: order.orderId,
      clientOrderId: order.clientOrderId,
      userId: order.userId,
      algo: order.strategy,
      asset: child.asset,
      side: child.side,
      quantity: child.quantity,
      limitPrice: child.limitPrice,
      marketPrice: positivePrice(prices[child.asset]),
      sliceIndex: child.sliceIndex,
      ts: now,
    });
    logger.info(
      `${order.strategy} ${order.orderId} ${child.leg} ${child.childId}: ${child.side} ${child.quantity} ${child.asset} @ ${child.limitPrice ?? "mkt"}`
    );
  }
  if (children.length > 0) {
    await heartbeat({
      algo: order.strategy,
      orderId: order.orderId,
      asset: order.asset,
      event: "leg",
    });
  }
}

function runLoop(): void {
  setTimeout(() => {
    const ids = [...working.keys()].filter((id) => !evaluating.has(id));
    Promise.all(
      ids.map((id) => {
        // Claim before the first await so an overlapping pass skips this order.
        evaluating.add(id);
        return evaluate(id)
          .catch((err) => logger.error(`Evaluation failed for ${id}`, { err }))
          .finally(() => evaluating.delete(id));
      })
    ).finally(runLoop);
  }, TICK_MS);
}

await createTypedConsumer("algo-host-routed", [
  {
    topic: "orders.routed",
    schema: RoutedOrderSchema,
    handler: (order: RoutedOrder) => {
      accept(order).catch((err) => logger.error(`Could not start ${order.orderId}`, { err }));
    },
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to orders.routed", { err });
  return null;
});

await createTypedConsumer("algo-host-signals", [
  {
    topic: "news.events.normalised",
    schema: NewsEventSchema,
    handler: (event: NewsEventMessage) => recordNewsEvent(signals, event),
  },
  {
    topic: "market.external.events",
    schema: MarketAdapterEventSchema,
    handler: (event: AdapterEventMessage) => recordAdapterEvent(signals, event),
  },
]).catch((err) => {
  logger.warn("Cannot subscribe to news and event feeds; signal plugins will see none", { err });
  return null;
});

runLoop();
serveAlgoHealth(PORT, "algo-host", VERSION, () => working.size);
logger.info(`Algo host listening on ${PORT}, plugins: ${Object.keys(PLUGINS).join(", ")}`);
