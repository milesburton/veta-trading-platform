import { priceDecimals, roundHalfEven } from "#veta/rounding";
import type { OrderNew } from "#veta/schemas/orders";
import { getTraderArchetype, STARTER_MAX_ORDER_QTY } from "#veta/trader-archetypes";
import type { PositionTracker, Side } from "./position-tracker.ts";

interface DeskConfig {
  desk: OrderNew["desk"];
  instrumentType: OrderNew["instrumentType"];
  symbols: readonly string[];
}

const EQUITY_SYMBOLS = ["AAPL", "MSFT", "GOOGL", "AMZN", "TSLA", "NVDA", "META", "JPM", "GS", "V"];

// Real symbols pulled from market-sim's asset universes (fx-assets.ts,
// commodity-assets.ts, shared/curatedBonds.ts) so orders look like the
// instruments the platform actually simulates prices for, without a
// cross-service import of those service-specific files.
export const DESK_CONFIG: Record<string, DeskConfig> = {
  equity: { desk: "equity", instrumentType: "equity", symbols: EQUITY_SYMBOLS },
  fx: {
    desk: "fx",
    instrumentType: "fx",
    symbols: [
      "EUR/USD",
      "GBP/USD",
      "USD/JPY",
      "AUD/USD",
      "USD/CAD",
      "USD/CHF",
      "EUR/GBP",
      "NZD/USD",
    ],
  },
  fi: {
    desk: "fi",
    instrumentType: "bond",
    symbols: ["US3M", "US6M", "US1Y", "US2Y", "US3Y", "US5Y", "US7Y", "US10Y", "US20Y", "US30Y"],
  },
  derivatives: { desk: "derivatives", instrumentType: "option", symbols: EQUITY_SYMBOLS },
  commodities: {
    desk: "commodities",
    instrumentType: "commodity",
    symbols: ["CL1!", "NG1!", "GC1!", "SI1!", "HG1!", "ZC1!", "ZW1!", "ZS1!"],
  },
};

const STRATEGY_WEIGHTS: Record<string, number> = {
  LIMIT: 30,
  TWAP: 20,
  VWAP: 15,
  POV: 12,
  ICEBERG: 8,
  SNIPER: 5,
  ARRIVAL_PRICE: 5,
  MOMENTUM: 3,
  IS: 2,
};

const MIN_QUANTITY = 100;
const MAX_QUANTITY = 2_000;
// Limit offset from mid, positive = towards crossing the spread. Mostly
// marketable so orders fill, well inside the 2% fat-finger check.
const MAX_AGGRESSIVE_PCT = 0.003;
const MAX_PASSIVE_PCT = 0.001;

export interface DecisionEngineConfig {
  archetypeId: string;
  userId: string;
  symbols?: readonly string[];
  random?: () => number;
}

export interface Decision {
  kind: "order";
  order: OrderNew;
}

export interface Skip {
  kind: "skip";
  skippedReason: string;
}

function pickWeighted(weights: Record<string, number>, random: () => number): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = random() * total;
  for (const [key, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return key;
  }
  return entries[0][0];
}

export class DecisionEngine {
  #archetypeId: string;
  #userId: string;
  #allowedStrategies: string[];
  #desk: DeskConfig;
  #symbols: readonly string[];
  #random: () => number;
  #counter = 0;

  constructor(config: DecisionEngineConfig) {
    const archetype = getTraderArchetype(config.archetypeId);
    if (!archetype) {
      throw new Error(`Unknown trader archetype: ${config.archetypeId}`);
    }
    const desk = DESK_CONFIG[archetype.allowedDesks];
    if (!desk) {
      throw new Error(`No desk config for allowedDesks: ${archetype.allowedDesks}`);
    }
    this.#archetypeId = archetype.id;
    this.#userId = config.userId;
    this.#allowedStrategies = archetype.allowedStrategies.split(",").map((s) => s.trim());
    this.#desk = desk;
    this.#symbols = config.symbols ?? desk.symbols;
    this.#random = config.random ?? Math.random;
  }

  get desk(): string | undefined {
    return this.#desk.desk;
  }

  #pickStrategy(): string {
    const weights: Record<string, number> = {};
    for (const strategy of this.#allowedStrategies) {
      if (strategy in STRATEGY_WEIGHTS) weights[strategy] = STRATEGY_WEIGHTS[strategy];
    }
    if (Object.keys(weights).length === 0) {
      return this.#allowedStrategies[0];
    }
    return pickWeighted(weights, this.#random);
  }

  #pickSide(): Side {
    return this.#random() < 0.5 ? "BUY" : "SELL";
  }

  #pickQuantity(): number {
    const range = Math.min(MAX_QUANTITY, STARTER_MAX_ORDER_QTY / 5) - MIN_QUANTITY;
    return Math.round(MIN_QUANTITY + this.#random() * range);
  }

  #nextClientOrderId(): string {
    this.#counter += 1;
    return `synthetic-${this.#archetypeId}-${Date.now()}-${this.#counter}`;
  }

  decide(
    tracker: PositionTracker,
    midPriceFor: (symbol: string) => number | undefined
  ): Decision | Skip {
    if (tracker.openOrderCount() >= 30) {
      return { kind: "skip", skippedReason: "open-order cap reached" };
    }

    const side = this.#pickSide();
    const unblocked = this.#symbols.filter((symbol) => !tracker.hasOpenOpposite(symbol, side));
    if (unblocked.length === 0) {
      return { kind: "skip", skippedReason: "no symbol without an open opposite-side order" };
    }
    const priced = unblocked.filter((symbol) => (midPriceFor(symbol) ?? 0) > 0);
    if (priced.length === 0) {
      return { kind: "skip", skippedReason: `no live price for ${unblocked.join(", ")}` };
    }
    const symbol = tracker.pickLeastConcentrated(priced);
    const mid = midPriceFor(symbol) as number;

    const strategy = this.#pickStrategy();
    const quantity = this.#pickQuantity();
    const offset = -MAX_PASSIVE_PCT + this.#random() * (MAX_AGGRESSIVE_PCT + MAX_PASSIVE_PCT);
    const signedOffset = side === "BUY" ? offset : -offset;
    const limitPrice = roundHalfEven(mid * (1 + signedOffset), priceDecimals(symbol));

    const order: OrderNew = {
      clientOrderId: this.#nextClientOrderId(),
      userId: this.#userId,
      asset: symbol,
      side,
      quantity,
      limitPrice,
      strategy: strategy as OrderNew["strategy"],
      instrumentType: this.#desk.instrumentType,
      desk: this.#desk.desk,
    };

    return { kind: "order", order };
  }
}
