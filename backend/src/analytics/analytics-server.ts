import "#veta/bootstrap";
/**
 * Analytics Service, port 5014
 *
 * Endpoints:
 *   POST /quote,                   Black-Scholes option price + Greeks
 *   POST /scenario,                Scenario matrix (spot/vol shocks) with Monte Carlo
 *   POST /recommend,               Trade recommendations (rule-based or signal-driven)
 *   GET  /vol-profile/:symbol,     EWMA vol trend series for charting
 *   GET  /greeks-surface/:symbol , Greeks across strike range at given expiry
 *   POST /bond-price,              Bond pricing (DCF, duration, convexity, DV01)
 *   POST /yield-curve,             Nelson-Siegel spot curve + forward rates
 *   GET  /price-fan/:symbol,       GBM forward price fan (p5/p25/p50/p75/p95)
 *   POST /spread-analysis,         Z-spread, G-spread, OAS vs Nelson-Siegel curve
 *   POST /duration-ladder,         Key-rate DV01 ladder for a bond portfolio
 *   POST /rate-option,             Black-76 swaption, cap/floor or bond option + Greeks
 *   POST /rate-option-strategy,    multi-leg rate option strategy, Greeks and expiry profile
 *   POST /swap,                    OIS swap par rate, PV, DV01 and theta
 *   GET  /vol-surface/:symbol,     Implied vol surface (5 expiries × 9 strikes)
 *   GET  /health
 */
import { decodePathSegment, json, serveJsonService } from "#veta/http";
import { logger } from "#veta/logger";
import { armIdleExit } from "../shared/idle-exit.ts";
import { blackScholes } from "./black-scholes.ts";
import { priceBond } from "./bond-pricing.ts";
import type { BondPosition } from "./duration-ladder.ts";
import { computeDurationLadder } from "./duration-ladder.ts";
import { monteCarlo } from "./monte-carlo.ts";
import { priceFan } from "./price-fan.ts";
import {
  priceRateOptionStrategy,
  validateRateOptionStrategyRequest,
} from "./rate-option-strategies.ts";
import { priceRateOption, validateRateOptionRequest } from "./rate-options.ts";
import {
  DEFAULT_EXPIRIES_SECS,
  generateStrikes,
  scoreOption,
  scoreOptionWithSignal,
} from "./recommendation-engine.ts";
import type { SpreadAnalysisRequest } from "./spread-analysis.ts";
import { computeSpreadAnalysis } from "./spread-analysis.ts";
import { priceSwap, type SwapRequest, validateSwapRequest } from "./swaps.ts";
import type {
  BondPriceRequest,
  BondPriceResponse,
  GreeksSurfacePoint,
  GreeksSurfaceResponse,
  OptionQuoteRequest,
  OptionQuoteResponse,
  PriceFanResponse,
  RateOptionRequest,
  RateOptionStrategyRequest,
  RecommendationRequest,
  RecommendationResponse,
  ScenarioCell,
  ScenarioRequest,
  ScenarioResponse,
  VolProfileResponse,
  YieldCurveRequest,
  YieldCurveResponse,
} from "./types.ts";
import { buildVolSurface } from "./vol-surface.ts";
import { estimateVol, estimateVolProfile, fetchSpotPrice } from "./volatility-estimator.ts";
import { buildYieldCurveResponse } from "./yield-curve.ts";

const PORT = Number(process.env.ANALYTICS_PORT) || 5_014;
const VERSION = process.env.COMMIT_SHA || "dev";
const JOURNAL_URL = `http://${process.env.JOURNAL_HOST ?? "localhost"}:${
  process.env.JOURNAL_PORT ?? "5009"
}`;
const MARKET_SIM_URL = `http://${
  process.env.MARKET_SIM_HOST ?? "localhost"
}:${process.env.MARKET_SIM_PORT ?? "5000"}`;

function err(message: string, status = 400): Response {
  return json({ error: message }, status);
}

const assetPriceCache = new Map<string, number>();

async function loadAssetPrices(): Promise<void> {
  try {
    const res = await fetch(`${MARKET_SIM_URL}/assets`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return;
    const assets = (await res.json()) as { symbol: string; initialPrice: number }[];
    for (const a of assets) assetPriceCache.set(a.symbol, a.initialPrice);
  } catch {
    /* market-sim unreachable: the caller reports no spot */
  }
}

async function initialAssetPrice(symbol: string): Promise<number | null> {
  if (!assetPriceCache.has(symbol)) await loadAssetPrices();
  return assetPriceCache.get(symbol) ?? null;
}

async function resolveSpot(symbol: string): Promise<number | null> {
  return (await fetchSpotPrice(JOURNAL_URL, symbol)) ?? initialAssetPrice(symbol);
}

const IDLE_TIMEOUT_MS = Number(process.env.ANALYTICS_IDLE_TIMEOUT_SECONDS ?? "600") * 1_000;
const idleExit = armIdleExit(IDLE_TIMEOUT_MS);

serveJsonService({
  port: PORT,
  service: "analytics",
  version: VERSION,
  health: () => ({}),
  onRequest: () => idleExit.touch(),
  // fallow-ignore-next-line complexity
  handler: async (req, url, path) => {
    if (path === "/quote" && req.method === "POST") {
      let body: OptionQuoteRequest;
      try {
        body = (await req.json()) as OptionQuoteRequest;
      } catch {
        return err("Invalid JSON body");
      }

      const { symbol, optionType, strike, expirySecs, riskFreeRate = 0.05 } = body;
      if (!symbol || !optionType || !strike || !expirySecs) {
        return err("Missing required fields: symbol, optionType, strike, expirySecs");
      }

      const spot = await resolveSpot(symbol);
      if (spot === null) {
        return err(`Cannot resolve spot price for ${symbol}`, 404);
      }

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      const T = expirySecs / (365 * 86_400);
      const { price, greeks } = blackScholes(optionType, spot, strike, T, riskFreeRate, sigma);

      const response: OptionQuoteResponse = {
        symbol,
        optionType,
        strike,
        expirySecs,
        spotPrice: spot,
        impliedVol: sigma,
        price,
        greeks,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path === "/scenario" && req.method === "POST") {
      let body: ScenarioRequest;
      try {
        body = (await req.json()) as ScenarioRequest;
      } catch {
        return err("Invalid JSON body");
      }

      const {
        symbol,
        optionType,
        strike,
        expirySecs,
        riskFreeRate = 0.05,
        spotShocks,
        volShocks,
        timeDays = 0,
        paths = 1000,
      } = body;

      if (
        !symbol ||
        !optionType ||
        !strike ||
        !expirySecs ||
        !spotShocks?.length ||
        !volShocks?.length
      ) {
        return err("Missing required fields");
      }

      const spot = await resolveSpot(symbol);
      if (spot === null) {
        return err(`Cannot resolve spot price for ${symbol}`, 404);
      }

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      const baseT = expirySecs / (365 * 86_400);
      const timeElapsed = timeDays / 365;
      const adjustedT = Math.max(0, baseT - timeElapsed);

      const { price: baselinePrice } = blackScholes(
        optionType,
        spot,
        strike,
        baseT,
        riskFreeRate,
        sigma
      );

      const cells: ScenarioCell[][] = spotShocks.map((spotPct) => {
        const shockedSpot = spot * (1 + spotPct);
        return volShocks.map((volPct) => {
          const shockedSigma = Math.max(0.001, sigma + volPct);
          const { price: optionPrice } = blackScholes(
            optionType,
            shockedSpot,
            strike,
            adjustedT,
            riskFreeRate,
            shockedSigma
          );
          const pnl = optionPrice - baselinePrice;
          const pnlPct = baselinePrice > 0 ? pnl / baselinePrice : 0;
          const seedKey = `${symbol}-${optionType}-${strike}-${expirySecs}-${spotPct.toFixed(
            3
          )}-${volPct.toFixed(3)}`;
          const mc = monteCarlo(
            optionType,
            shockedSpot,
            strike,
            adjustedT,
            riskFreeRate,
            shockedSigma,
            paths,
            seedKey
          );
          return { spotPct, volPct, optionPrice, pnl, pnlPct, ...mc };
        });
      });

      const response: ScenarioResponse = {
        symbol,
        optionType,
        strike,
        expirySecs,
        spotPrice: spot,
        impliedVol: sigma,
        baselinePrice,
        spotShocks,
        volShocks,
        cells,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path === "/recommend" && req.method === "POST") {
      let body: RecommendationRequest;
      try {
        body = (await req.json()) as RecommendationRequest;
      } catch {
        return err("Invalid JSON body");
      }

      const {
        symbol,
        riskFreeRate = 0.05,
        strikes: reqStrikes,
        expiries: reqExpiries,
        signal,
      } = body;
      if (!symbol) return err("Missing required field: symbol");

      const spot = await resolveSpot(symbol);
      if (spot === null) {
        return err(`Cannot resolve spot price for ${symbol}`, 404);
      }

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      const strikes = reqStrikes ?? generateStrikes(spot);
      const expiries = reqExpiries ?? DEFAULT_EXPIRIES_SECS;

      const recommendations = [];
      for (const K of strikes) {
        for (const expirySecs of expiries) {
          const T = expirySecs / (365 * 86_400);
          for (const optionType of ["call", "put"] as const) {
            const rec = signal
              ? scoreOptionWithSignal(optionType, spot, K, T, riskFreeRate, sigma, signal)
              : scoreOption(optionType, spot, K, T, riskFreeRate, sigma);
            recommendations.push(rec);
          }
        }
      }

      recommendations.sort((a, b) => b.score - a.score);

      const response: RecommendationResponse = {
        symbol,
        spotPrice: spot,
        impliedVol: sigma,
        recommendations,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path.startsWith("/vol-profile/") && req.method === "GET") {
      const symbol = decodePathSegment(path.slice("/vol-profile/".length));
      if (!symbol) return err("Missing symbol");

      const profile = await estimateVolProfile(JOURNAL_URL, symbol);
      if (!profile) return err(`Insufficient candle data for ${symbol}`, 404);

      const spot = await resolveSpot(symbol);

      const response: VolProfileResponse = {
        symbol,
        spotPrice: spot,
        ewmaVol: profile.ewmaVol,
        rollingVol: profile.rollingVol,
        series: profile.ewmaSeries,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path.startsWith("/greeks-surface/") && req.method === "GET") {
      const symbol = decodePathSegment(path.slice("/greeks-surface/".length));
      if (!symbol) return err("Missing symbol");

      const expirySecs = Number(url.searchParams.get("expirySecs")) || 30 * 86_400;
      const riskFreeRate = Number(url.searchParams.get("riskFreeRate")) || 0.05;

      const spot = await resolveSpot(symbol);
      if (!spot) return err(`Cannot resolve spot for ${symbol}`, 404);

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      const T = expirySecs / (365 * 86_400);

      const strikePoints: GreeksSurfacePoint[] = Array.from({ length: 25 }, (_, i) => {
        const K = spot * (0.7 + i * (0.6 / 24));
        const { price: callPrice, greeks } = blackScholes("call", spot, K, T, riskFreeRate, sigma);
        return {
          strike: K,
          moneyness: K / spot,
          callDelta: greeks.delta,
          gamma: greeks.gamma,
          theta: greeks.theta,
          vega: greeks.vega,
          callPrice,
        };
      });

      const response: GreeksSurfaceResponse = {
        symbol,
        spotPrice: spot,
        impliedVol: sigma,
        expirySecs,
        strikes: strikePoints,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path === "/bond-price" && req.method === "POST") {
      let body: BondPriceRequest;
      try {
        body = (await req.json()) as BondPriceRequest;
      } catch {
        return err("Invalid JSON body");
      }

      const { couponRate, totalPeriods, yieldAnnual } = body;
      if (couponRate == null || totalPeriods == null || yieldAnnual == null) {
        return err("Missing required fields: couponRate, totalPeriods, yieldAnnual");
      }

      const response: BondPriceResponse = priceBond(body);
      return json(response);
    }

    if (path === "/yield-curve" && req.method === "POST") {
      let body: YieldCurveRequest = {};
      try {
        body = (await req.json()) as YieldCurveRequest;
      } catch {
        /* empty body is fine */
      }

      const response: YieldCurveResponse = buildYieldCurveResponse(body.params);
      return json(response);
    }

    if (path.startsWith("/price-fan/") && req.method === "GET") {
      const symbol = decodePathSegment(path.slice("/price-fan/".length));
      if (!symbol) return err("Missing symbol");

      const steps = Math.max(1, Math.min(200, Number(url.searchParams.get("steps")) || 24));
      const stepSecs = Math.max(60, Number(url.searchParams.get("stepSecs")) || 3600);
      const paths = Math.max(100, Math.min(2000, Number(url.searchParams.get("paths")) || 500));
      const riskFreeRate = Number(url.searchParams.get("riskFreeRate")) || 0.05;

      const spot = await resolveSpot(symbol);
      if (spot === null) {
        return err(`Cannot resolve spot price for ${symbol}`, 404);
      }

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      const seedKey = `fan-${symbol}-${steps}-${stepSecs}`;

      const fanSteps = priceFan(spot, sigma, riskFreeRate, steps, stepSecs, paths, seedKey);

      const response: PriceFanResponse = {
        symbol,
        spotPrice: spot,
        impliedVol: sigma,
        riskFreeRate,
        steps: fanSteps,
        computedAt: Date.now(),
      };
      return json(response);
    }

    if (path === "/spread-analysis" && req.method === "POST") {
      let body: SpreadAnalysisRequest;
      try {
        body = (await req.json()) as SpreadAnalysisRequest;
      } catch {
        return err("Invalid JSON body");
      }
      const { couponRate, totalPeriods, yieldAnnual } = body;
      if (couponRate == null || totalPeriods == null || yieldAnnual == null) {
        return err("Missing required fields: couponRate, totalPeriods, yieldAnnual");
      }
      return json(computeSpreadAnalysis(body));
    }

    if (path === "/duration-ladder" && req.method === "POST") {
      let body: { positions: BondPosition[] };
      try {
        body = (await req.json()) as { positions: BondPosition[] };
      } catch {
        return err("Invalid JSON body");
      }
      if (!body.positions?.length) {
        return err("positions array required and must be non-empty");
      }
      return json(computeDurationLadder(body.positions));
    }

    if (path === "/rate-option" && req.method === "POST") {
      let body: RateOptionRequest;
      try {
        body = (await req.json()) as RateOptionRequest;
      } catch {
        return err("Invalid JSON body");
      }
      const problem = validateRateOptionRequest(body ?? {});
      if (problem) return err(problem);
      return json(priceRateOption(body));
    }

    if (path === "/rate-option-strategy" && req.method === "POST") {
      let body: RateOptionStrategyRequest;
      try {
        body = (await req.json()) as RateOptionStrategyRequest;
      } catch {
        return err("Invalid JSON body");
      }
      const problem = validateRateOptionStrategyRequest(body ?? {});
      if (problem) return err(problem);
      return json(priceRateOptionStrategy(body));
    }

    if (path === "/swap" && req.method === "POST") {
      let body: SwapRequest;
      try {
        body = (await req.json()) as SwapRequest;
      } catch {
        return err("Invalid JSON body");
      }
      const problem = validateSwapRequest(body ?? {});
      if (problem) return err(problem);
      return json(priceSwap(body));
    }

    if (path.startsWith("/vol-surface/") && req.method === "GET") {
      const symbol = decodePathSegment(path.slice("/vol-surface/".length));
      if (!symbol) return err("Missing symbol");

      const spot = await resolveSpot(symbol);
      if (spot === null) {
        return err(`Cannot resolve spot price for ${symbol}`, 404);
      }

      const sigma = await estimateVol(JOURNAL_URL, symbol);
      return json(buildVolSurface(symbol, spot, sigma));
    }

    return json({ error: "Not Found" }, 404);
  },
});

logger.info(`Analytics service running on port ${PORT}`);
