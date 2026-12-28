import { useSignal } from "@preact/signals-react";
import type { UnknownAction } from "@reduxjs/toolkit";
import { isPluginStrategy, isTwoSidedStrategy, PLUGIN_ALGO_CATALOGUE } from "@shared/algoCatalogue";
import { PLUGIN_STRATEGIES } from "@shared/primitives";
import { ROLE_LABELS } from "@veta/frontend/auth/rbac.ts";
import { Glyph } from "@veta/frontend/components/Glyph.tsx";
import {
  fieldErrorProps,
  TICKET_MESSAGES_ID,
} from "@veta/frontend/components/OrderTicket/fieldErrors.ts";
import { useTradingContext } from "@veta/frontend/context/TradingContext.tsx";
import { BOND_UNIVERSE } from "@veta/frontend/data/bondUniverse.ts";
import { resolveSession } from "@veta/frontend/domain/market/marketSession.ts";
import { QuickTradeIntentSchema } from "@veta/frontend/domain/quickTrade/parse.ts";
import { availableInstrumentTypes } from "@veta/frontend/domain/ticket/rules/deskAccess";
import type { TicketContext } from "@veta/frontend/domain/ticket/ticketTypes.ts";
import { useTicketResolution } from "@veta/frontend/domain/ticket/useTicketResolution.ts";
import { useChannelIn } from "@veta/frontend/hooks/useChannelIn.ts";
import { useGetBondPriceMutation, useGetQuoteMutation } from "@veta/frontend/store/analyticsApi.ts";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { submitOrderThunk } from "@veta/frontend/store/ordersSlice.ts";
import { saveUiPrefs, setActiveSide, setActiveStrategy } from "@veta/frontend/store/uiSlice.ts";
import type { InstrumentType, Trade } from "@veta/frontend/types.ts";
import type { BondPriceResponse, OptionQuoteResponse } from "@veta/frontend/types/analytics.ts";
import { formatPrice } from "@veta/frontend/utils/formatPrice.ts";
import { useEffect, useRef } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { AssetSelector } from "./AssetSelector";
import { AiOrderNotice } from "./OrderTicket/AiOrderNotice";
import { AssetInfoBar } from "./OrderTicket/AssetInfoBar";
import {
  buildAlgoParams,
  type PluginInputs,
  pluginParamErrors,
} from "./OrderTicket/buildAlgoParams";
import { buildTrade } from "./OrderTicket/buildTrade";
import { OPTION_EXPIRIES, TIF_OPTIONS, type TifValue } from "./OrderTicket/constants";
import { OptionPreview } from "./OrderTicket/OptionPreview";
import { OrderPreview } from "./OrderTicket/OrderPreview";
import { PluginStrategyParams } from "./OrderTicket/PluginStrategyParams";
import { StrategyParams } from "./StrategyParams";

export function OrderTicket() {
  const dispatch = useAppDispatch();
  const { registerTicketRef } = useTradingContext();
  const channelIn = useChannelIn();
  const userRole = useAppSelector((s) => s.auth.user?.role);
  const userId = useAppSelector((s) => s.auth.user?.id);
  const blocks = useAppSelector((s) => s.killSwitch.blocks);

  const assets = useAppSelector((s) => s.market.assets);
  const prices = useAppSelector((s) => s.market.prices);
  const activeStrategy = useAppSelector((s) => s.ui.activeStrategy);
  // Market making quotes both sides: side is not used and quantity is an inventory limit.
  const twoSided = isTwoSidedStrategy(activeStrategy);
  const activeSide = useAppSelector((s) => s.ui.activeSide);
  const limits = useAppSelector((s) => s.auth.limits);
  const sessionPhase = useAppSelector((s) => s.market.sessionPhase);

  const [getQuote] = useGetQuoteMutation();

  const instrumentType = useSignal<InstrumentType>("equity");
  const assetSearch = useSignal("AAPL");
  const quantity = useSignal("100");
  const submitting = useSignal(false);
  const aiText = useSignal<string | null>(null);
  const aiConfirmed = useSignal(false);
  const feedback = useSignal<{ ok: boolean; msg: string } | null>(null);

  const limitPrice = useSignal("");
  const expiresAt = useSignal("300");
  const tif = useSignal<TifValue>("DAY");
  const pluginInputs = useSignal<PluginInputs>({});
  const twapSlices = useSignal("10");
  const twapCap = useSignal("25");
  const povRate = useSignal("10");
  const povMin = useSignal("10");
  const povMax = useSignal("500");
  const vwapDev = useSignal("0.5");
  const vwapStart = useSignal("0");
  const vwapEnd = useSignal("300");
  const icebergVisible = useSignal("100");
  const sniperAggression = useSignal("80");
  const sniperMaxVenues = useSignal("2");
  const apUrgency = useSignal("50");
  const apMaxSlippageBps = useSignal("30");
  const isUrgency = useSignal("50");
  const isMaxSlippageBps = useSignal("30");
  const isMinSlices = useSignal("3");
  const isMaxSlices = useSignal("10");
  const momentumThreshold = useSignal("20");
  const momentumMaxTranches = useSignal("5");
  const momentumShortEma = useSignal("5");
  const momentumLongEma = useSignal("20");
  const momentumCooldown = useSignal("3");

  const optionType = useSignal<"call" | "put">("call");
  const optionStrike = useSignal("");
  const optionExpiry = useSignal(String(30 * 86_400));
  const optionQuote = useSignal<OptionQuoteResponse | null>(null);
  const quoteFetching = useSignal(false);

  const bondSymbol = useSignal(BOND_UNIVERSE[4]?.symbol ?? "US10Y");
  const bondYield = useSignal("");
  const bondQuote = useSignal<BondPriceResponse | null>(null);
  const bondFetching = useSignal(false);

  const [getBondPrice] = useGetBondPriceMutation();
  const bondDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const quoteDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const formRef = useRef<HTMLFormElement | null>(null);
  const assetInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    registerTicketRef(assetInputRef.current);
  }, [registerTicketRef]);

  useEffect(() => {
    const available = availableInstrumentTypes(limits.allowed_desks ?? ["equity"]);
    if (available.length > 0 && !available.includes(instrumentType.value)) {
      instrumentType.value = available[0];
    }
  }, [limits.allowed_desks, instrumentType]);

  // oxlint-disable react/exhaustive-deps -- one-shot mount-time prefill from URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(globalThis.location.search);
    const raw = search.get("prefill");
    if (!raw) return;
    try {
      const intent = QuickTradeIntentSchema.parse(JSON.parse(decodeURIComponent(raw)));
      aiText.value = search.get("aiText")?.slice(0, 200) || null;
      assetSearch.value = intent.symbol;
      dispatch(setActiveSide(intent.side));
      if (intent.quantity !== undefined) quantity.value = String(intent.quantity);
      else if (aiText.value) quantity.value = "";
      if (intent.limitPrice !== undefined) limitPrice.value = String(intent.limitPrice);
      if (intent.strategy) dispatch(setActiveStrategy(intent.strategy));
      else if (aiText.value) dispatch(setActiveStrategy("LIMIT"));
      if (intent.tif) tif.value = intent.tif;
      if (intent.twapDurationMinutes !== undefined) {
        twapSlices.value = String(Math.max(1, Math.round(intent.twapDurationMinutes / 3)));
      }
      if (intent.povRatePercent !== undefined) povRate.value = String(intent.povRatePercent);
      if (intent.icebergVisibleQty !== undefined) {
        icebergVisible.value = String(intent.icebergVisibleQty);
      }
    } catch {
      return;
    }
  }, []);
  // oxlint-enable react/exhaustive-deps

  const selectedAsset = assets.find((a) => a.symbol === assetSearch.value) ?? assets[0];
  const currentPrice = selectedAsset ? prices[selectedAsset.symbol] : undefined;
  const lotSize = selectedAsset?.lotSize ?? 1;

  useEffect(() => {
    if (currentPrice && instrumentType.value === "equity" && !limitPrice.value) {
      limitPrice.value = formatPrice(selectedAsset?.symbol ?? "", currentPrice);
    }
  }, [currentPrice, selectedAsset, instrumentType, limitPrice]);

  function selectAsset(symbol: string) {
    assetSearch.value = symbol;
    const price = prices[symbol];
    const asset = assets.find((a) => a.symbol === symbol);
    const assetClass = asset?.assetClass;
    if (assetClass === "fx" && instrumentType.value !== "fx") {
      instrumentType.value = "fx";
    } else if (assetClass === "commodity" && instrumentType.value !== "commodity") {
      instrumentType.value = "commodity";
    } else if (
      (!assetClass || assetClass === "equity") &&
      (instrumentType.value === "fx" || instrumentType.value === "commodity")
    ) {
      instrumentType.value = "equity";
    }
    if (
      instrumentType.value === "equity" ||
      instrumentType.value === "fx" ||
      instrumentType.value === "commodity"
    ) {
      limitPrice.value = price ? formatPrice(symbol, price) : "";
    }
    optionQuote.value = null;
    scheduleQuoteFetch();
  }

  const channelAsset = channelIn.selectedAsset;
  // oxlint-disable react/exhaustive-deps -- signal read is reactive, selectAsset is stable
  useEffect(() => {
    if (channelAsset && channelAsset !== assetSearch.value) {
      selectAsset(channelAsset);
    }
  }, [channelAsset]);
  // oxlint-enable react/exhaustive-deps

  function scheduleQuoteFetch() {
    if (instrumentType.value !== "option") return;
    if (quoteDebounceRef.current) clearTimeout(quoteDebounceRef.current);
    quoteDebounceRef.current = setTimeout(async () => {
      const symbol = assetSearch.value;
      const strike = Number(optionStrike.value);
      const expirySecs = Number(optionExpiry.value);
      if (!symbol || strike <= 0 || expirySecs <= 0) return;
      quoteFetching.value = true;
      try {
        const result = await getQuote({
          symbol,
          optionType: optionType.value,
          strike,
          expirySecs,
        });
        if ("data" in result && result.data) {
          optionQuote.value = result.data;
          limitPrice.value = result.data.price.toFixed(4);
        }
      } finally {
        quoteFetching.value = false;
      }
    }, 600);
  }

  function handleSwitchToOptions() {
    instrumentType.value = "option";
    dispatch(setActiveStrategy("LIMIT"));
    optionQuote.value = null;
    scheduleQuoteFetch();
  }

  function handleSwitchToEquity() {
    instrumentType.value = "equity";
    optionQuote.value = null;
    const price = currentPrice;
    if (price) {
      limitPrice.value = formatPrice(selectedAsset?.symbol ?? "", price);
    }
  }

  function handleSwitchToBond() {
    instrumentType.value = "bond";
    dispatch(setActiveStrategy("LIMIT"));
    bondQuote.value = null;
    scheduleBondQuoteFetch();
  }

  function scheduleBondQuoteFetch() {
    if (bondDebounceRef.current) clearTimeout(bondDebounceRef.current);
    bondDebounceRef.current = setTimeout(async () => {
      const def = BOND_UNIVERSE.find((b) => b.symbol === bondSymbol.value);
      if (!def) return;
      const yld = Number(bondYield.value) > 0 ? Number(bondYield.value) / 100 : def.initialYield;
      bondFetching.value = true;
      try {
        const result = await getBondPrice({
          face: def.faceValue,
          couponRate: def.couponRate,
          periodsPerYear: def.periodsPerYear,
          totalPeriods: def.totalPeriods,
          yieldAnnual: yld,
        });
        if ("data" in result && result.data) {
          bondQuote.value = result.data;
          limitPrice.value = (result.data.price / def.faceValue).toFixed(6);
        }
      } finally {
        bondFetching.value = false;
      }
    }, 600);
  }

  const qty = Number(quantity.value);
  const lx = Number(limitPrice.value);
  const isOptions = instrumentType.value === "option";
  const isBond = instrumentType.value === "bond";
  const isExtendedHours = sessionPhase === "PRE_MARKET" || sessionPhase === "AFTER_HOURS";

  const optionStrikeNum = Number(optionStrike.value);
  const selectedBondDef = BOND_UNIVERSE.find((b) => b.symbol === bondSymbol.value);

  // --- Rule engine: build context and resolve ticket state ---
  const ticketCtx: TicketContext = {
    userId,
    userRole,
    limits,
    killBlocks: blocks,
    instrument: {
      instrumentType: instrumentType.value,
      symbol: selectedAsset?.symbol ?? "",
      lotSize,
      currentPrice,
      orderBookMid: undefined, // OrderPreview handles its own book lookup
    },
    draft: {
      side: activeSide,
      quantity: qty,
      limitPrice: lx,
      strategy: activeStrategy,
      expiresAtSecs: Number(expiresAt.value),
      tif: tif.value,
    },
    option: {
      optionType: optionType.value,
      strike: optionStrikeNum,
      expirySecs: Number(optionExpiry.value),
      hasQuote: !!optionQuote.value,
      isFetching: quoteFetching.value,
    },
    bond: {
      symbol: bondSymbol.value,
      yieldPct: Number(bondYield.value),
      hasQuote: !!bondQuote.value,
      isFetching: bondFetching.value,
      hasBondDef: !!selectedBondDef,
    },
    dirtyFields: new Set(),
    session: resolveSession(sessionPhase),
  };

  const resolution = useTicketResolution(ticketCtx);

  // Compatibility: map resolution back to the shapes the rest of the component uses
  const limitWarnings = [
    ...resolution.warnings.map((d) => d.message),
    ...resolution.errors.map((d) => d.message),
  ];
  const needsAiConfirm = aiText.value !== null && !aiConfirmed.value;
  const pluginErrors = pluginParamErrors(activeStrategy, pluginInputs.value);
  const isValid = resolution.canSubmit && !needsAiConfirm && pluginErrors.length === 0;

  function currentAlgoParams() {
    return buildAlgoParams(
      activeStrategy,
      {
        twapSlices: twapSlices.value,
        twapCap: twapCap.value,
        povRate: povRate.value,
        povMin: povMin.value,
        povMax: povMax.value,
        vwapDev: vwapDev.value,
        vwapStart: vwapStart.value,
        vwapEnd: vwapEnd.value,
        icebergVisible: icebergVisible.value,
        sniperAggression: sniperAggression.value,
        sniperMaxVenues: sniperMaxVenues.value,
        apUrgency: apUrgency.value,
        apMaxSlippageBps: apMaxSlippageBps.value,
        isUrgency: isUrgency.value,
        isMaxSlippageBps: isMaxSlippageBps.value,
        isMinSlices: isMinSlices.value,
        isMaxSlices: isMaxSlices.value,
        momentumThreshold: momentumThreshold.value,
        momentumMaxTranches: momentumMaxTranches.value,
        momentumShortEma: momentumShortEma.value,
        momentumLongEma: momentumLongEma.value,
        momentumCooldown: momentumCooldown.value,
      },
      pluginInputs.value
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isValid || submitting.value || !selectedAsset) return;

    submitting.value = true;
    feedback.value = null;

    const trade: Trade = buildTrade({
      selectedAsset,
      activeSide,
      qty,
      isOptions,
      isBond,
      selectedBondDef,
      optionType: optionType.value,
      optionStrikeNum,
      optionExpirySecs: Number(optionExpiry.value),
      optionPremium: optionQuote.value?.price,
      bondPrice: bondQuote.value?.price,
      bondYieldValue: bondYield.value,
      lx,
      expiresAtSecs: Number(expiresAt.value),
      instrumentType: instrumentType.value,
      algoParams: currentAlgoParams(),
    });

    try {
      await dispatch(submitOrderThunk(trade)).unwrap();
      aiText.value = null;
      aiConfirmed.value = false;
      if (isOptions) {
        feedback.value = {
          ok: false,
          msg: "Options not supported in this simulation, order rejected",
        };
      } else if (isBond) {
        feedback.value = { ok: true, msg: "Bond order submitted." };
        quantity.value = "100";
        bondQuote.value = null;
        scheduleBondQuoteFetch();
      } else {
        feedback.value = { ok: true, msg: "Order submitted." };
        quantity.value = "100";
        limitPrice.value = currentPrice ? formatPrice(selectedAsset.symbol, currentPrice) : "";
      }
    } catch {
      feedback.value = { ok: false, msg: "Failed to submit order." };
    } finally {
      submitting.value = false;
      setTimeout(() => {
        feedback.value = null;
      }, 4_000);
    }
  }

  useHotkeys(
    "ctrl+enter",
    () => {
      formRef.current?.requestSubmit();
    },
    { preventDefault: true }
  );
  useHotkeys(
    "escape",
    () => {
      quantity.value = "100";
      limitPrice.value = currentPrice ? formatPrice(selectedAsset?.symbol ?? "", currentPrice) : "";
      feedback.value = null;
    },
    { preventDefault: false }
  );

  const symbol = selectedAsset?.symbol ?? "";

  if (resolution.roleLocked) {
    const roleLabel = userRole ? ROLE_LABELS[userRole] : null;
    const heading = roleLabel ? `${roleLabel} account` : "Order entry unavailable";
    const icon = userRole === "compliance" ? "🔍" : "⚙";
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 px-6 text-center">
        <span className="text-2xl" aria-hidden="true">
          {icon}
        </span>
        <p className="text-sm font-semibold text-default">{heading}</p>
        <p className="text-xs text-muted leading-relaxed">{resolution.roleLockedMessage}</p>
      </div>
    );
  }

  const allowedDesks = limits.allowed_desks ?? ["equity"];
  const canTradeEquity = allowedDesks.includes("equity");
  const canTradeDerivatives = allowedDesks.includes("derivatives");
  const canTradeFi = allowedDesks.includes("fi");
  const canTradeFx = allowedDesks.includes("fx");
  const canTradeCommodities = allowedDesks.includes("commodities");
  const isFx = instrumentType.value === "fx";
  const isCommodity = instrumentType.value === "commodity";
  const isEquityLike = !isOptions && !isBond && !isFx && !isCommodity;

  return (
    <div className="flex flex-col h-full" data-testid="order-ticket-panel">
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="flex flex-col gap-2.5 p-3 min-h-0 overflow-auto flex-1"
      >
        <div className="flex gap-1">
          {canTradeEquity && (
            <button
              type="button"
              aria-pressed={isEquityLike}
              onClick={handleSwitchToEquity}
              className={`flex-1 py-1 text-[11px] font-semibold rounded border transition-colors ${
                isEquityLike
                  ? "bg-divider border-muted text-primary"
                  : "bg-panel border-divider text-muted hover:border-muted"
              }`}
            >
              Equity
            </button>
          )}
          {canTradeDerivatives && (
            <button
              type="button"
              aria-pressed={isOptions}
              onClick={handleSwitchToOptions}
              className={`flex-1 py-1 text-[11px] font-semibold rounded border transition-colors ${
                isOptions
                  ? "bg-divider border-muted text-primary"
                  : "bg-panel border-divider text-muted hover:border-muted"
              }`}
            >
              Options
            </button>
          )}
          {canTradeFi && (
            <button
              type="button"
              aria-pressed={isBond}
              onClick={handleSwitchToBond}
              className={`flex-1 py-1 text-[11px] font-semibold rounded border transition-colors ${
                isBond
                  ? "bg-divider border-muted text-primary"
                  : "bg-panel border-divider text-muted hover:border-muted"
              }`}
            >
              Bond
            </button>
          )}
          {canTradeFx && (
            <button
              type="button"
              aria-pressed={isFx}
              onClick={() => {
                instrumentType.value = "fx";
                optionQuote.value = null;
              }}
              className={`flex-1 py-1 text-[11px] font-semibold rounded border transition-colors ${
                isFx
                  ? "bg-divider border-muted text-primary"
                  : "bg-panel border-divider text-muted hover:border-muted"
              }`}
            >
              FX
            </button>
          )}
          {canTradeCommodities && (
            <button
              type="button"
              aria-pressed={isCommodity}
              onClick={() => {
                instrumentType.value = "commodity";
                optionQuote.value = null;
              }}
              className={`flex-1 py-1 text-[11px] font-semibold rounded border transition-colors ${
                isCommodity
                  ? "bg-divider border-muted text-primary"
                  : "bg-panel border-divider text-muted hover:border-muted"
              }`}
            >
              Futures
            </button>
          )}
        </div>

        {!isOptions && !isBond && (
          <div>
            <label htmlFor="strategy" className="block text-xs text-muted mb-1">
              Strategy
            </label>
            <select
              id="strategy"
              {...fieldErrorProps(resolution.errors, "strategy")}
              data-testid="strategy-select"
              aria-label="Execution strategy"
              title="Choose how the order is executed. LIMIT sends a single order. TWAP/POV/VWAP are algorithmic strategies that slice the order over time."
              value={activeStrategy}
              onChange={(e) => {
                dispatch(setActiveStrategy(e.target.value as typeof activeStrategy));
                dispatch(saveUiPrefs() as unknown as UnknownAction);
              }}
              className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500"
            >
              <option value="LIMIT" disabled={!limits.allowed_strategies.includes("LIMIT")}>
                Limit Order{!limits.allowed_strategies.includes("LIMIT") ? " (not permitted)" : ""}
              </option>
              <option
                value="TWAP"
                disabled={!limits.allowed_strategies.includes("TWAP") || isExtendedHours}
              >
                TWAP, Time Weighted Avg Price
                {!limits.allowed_strategies.includes("TWAP")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="POV"
                disabled={!limits.allowed_strategies.includes("POV") || isExtendedHours}
              >
                POV, Percentage of Volume
                {!limits.allowed_strategies.includes("POV")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="VWAP"
                disabled={!limits.allowed_strategies.includes("VWAP") || isExtendedHours}
              >
                VWAP, Volume Weighted Avg Price
                {!limits.allowed_strategies.includes("VWAP")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="ICEBERG"
                disabled={!limits.allowed_strategies.includes("ICEBERG") || isExtendedHours}
              >
                ICEBERG, Hidden quantity reveal
                {!limits.allowed_strategies.includes("ICEBERG")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="SNIPER"
                disabled={!limits.allowed_strategies.includes("SNIPER") || isExtendedHours}
              >
                SNIPER, Multi-venue smart routing
                {!limits.allowed_strategies.includes("SNIPER")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="ARRIVAL_PRICE"
                disabled={!limits.allowed_strategies.includes("ARRIVAL_PRICE") || isExtendedHours}
              >
                ARRIVAL PRICE, Minimise arrival slippage
                {!limits.allowed_strategies.includes("ARRIVAL_PRICE")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="IS"
                disabled={!limits.allowed_strategies.includes("IS") || isExtendedHours}
              >
                IS, Implementation Shortfall
                {!limits.allowed_strategies.includes("IS")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              <option
                value="MOMENTUM"
                disabled={!limits.allowed_strategies.includes("MOMENTUM") || isExtendedHours}
              >
                MOMENTUM, EMA crossover entry
                {!limits.allowed_strategies.includes("MOMENTUM")
                  ? " (not permitted)"
                  : isExtendedHours
                    ? " (not available out of hours)"
                    : ""}
              </option>
              {PLUGIN_STRATEGIES.map((strategy) => (
                <option
                  key={strategy}
                  value={strategy}
                  disabled={!limits.allowed_strategies.includes(strategy) || isExtendedHours}
                >
                  {strategy.replaceAll("_", " ")}, {PLUGIN_ALGO_CATALOGUE[strategy].title}
                  {!limits.allowed_strategies.includes(strategy)
                    ? " (not permitted)"
                    : isExtendedHours
                      ? " (not available out of hours)"
                      : ""}
                </option>
              ))}
            </select>
            {isExtendedHours && (
              <p className="mt-1 text-xs text-warning" role="note">
                Extended hours: limit orders only. Algorithmic strategies are not permitted outside
                regular market hours.
              </p>
            )}
          </div>
        )}

        {!isBond && (
          <AssetSelector
            assets={assets}
            value={assetSearch.value}
            onChange={(v) => {
              assetSearch.value = v;
            }}
            onSelect={selectAsset}
            inputRef={assetInputRef}
            prices={prices}
          />
        )}

        {!isOptions && !isBond && symbol && <AssetInfoBar symbol={symbol} />}

        {isBond && (
          <>
            <div>
              <label htmlFor="bondSymbol" className="block text-xs text-muted mb-1">
                Bond / ISIN
              </label>
              <select
                id="bondSymbol"
                title="Select bond instrument to trade"
                value={bondSymbol.value}
                onChange={(e) => {
                  bondSymbol.value = e.target.value;
                  bondYield.value = "";
                  bondQuote.value = null;
                  scheduleBondQuoteFetch();
                }}
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-purple-500"
              >
                <optgroup label="US Treasuries">
                  {BOND_UNIVERSE.filter((b) => b.issuer === "UST").map((b) => (
                    <option key={b.symbol} value={b.symbol}>
                      {b.symbol}, {b.description}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Corporate">
                  {BOND_UNIVERSE.filter((b) => b.issuer === "Corp").map((b) => (
                    <option key={b.symbol} value={b.symbol}>
                      {b.symbol}, {b.description}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            {selectedBondDef && (
              <div className="rounded bg-panel/60 border border-divider/50 px-2.5 py-2 text-[10px] grid grid-cols-2 gap-x-4 gap-y-1">
                <div className="flex justify-between">
                  <span className="text-muted">ISIN</span>
                  <span className="tabular-nums text-default font-mono">
                    {selectedBondDef.isin}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Rating</span>
                  <span
                    className={`font-semibold ${
                      selectedBondDef.creditRating === "AAA"
                        ? "text-emerald-400"
                        : selectedBondDef.creditRating.startsWith("A")
                          ? "text-sky-400"
                          : "text-amber-400"
                    }`}
                  >
                    {selectedBondDef.creditRating}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Coupon</span>
                  <span className="tabular-nums text-default">
                    {(selectedBondDef.couponRate * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Maturity</span>
                  <span className="tabular-nums text-default">{selectedBondDef.maturityDate}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Face $</span>
                  <span className="tabular-nums text-default">
                    ${selectedBondDef.faceValue.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Issuer</span>
                  <span className="text-default">
                    {selectedBondDef.issuer === "UST"
                      ? "US Treasury"
                      : (selectedBondDef.sector ?? "Corp")}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="bondYield" className="block text-xs text-muted mb-1">
                Yield (% p.a.){" "}
                {selectedBondDef && (
                  <span className="text-subtle normal-case">
                    (ref {(selectedBondDef.initialYield * 100).toFixed(2)}%)
                  </span>
                )}
              </label>
              <input
                id="bondYield"
                type="number"
                step="0.01"
                min="0.01"
                title="Annualized bond yield used to compute clean price"
                value={bondYield.value}
                onChange={(e) => {
                  bondYield.value = e.target.value;
                  bondQuote.value = null;
                  scheduleBondQuoteFetch();
                }}
                placeholder={
                  selectedBondDef
                    ? `${(selectedBondDef.initialYield * 100).toFixed(2)}`
                    : "e.g. 4.75"
                }
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-purple-500 tabular-nums"
              />
            </div>

            {bondFetching.value && (
              <div className="text-[10px] text-subtle text-center py-1">Pricing bond…</div>
            )}
            {bondQuote.value && !bondFetching.value && (
              <section
                className="rounded bg-panel/60 border border-divider/50 px-2.5 py-2 text-[10px] grid grid-cols-2 gap-x-4 gap-y-1"
                aria-label="Bond price"
              >
                <div className="flex justify-between col-span-2">
                  <span className="text-muted">Clean Price</span>
                  <span className="tabular-nums font-semibold text-primary">
                    ${bondQuote.value.price.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Mod Duration</span>
                  <span className="tabular-nums text-default">
                    {bondQuote.value.modifiedDuration.toFixed(3)}y
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">DV01</span>
                  <span className="tabular-nums text-default">
                    ${bondQuote.value.dv01.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Convexity</span>
                  <span className="tabular-nums text-default">
                    {bondQuote.value.convexity.toFixed(3)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Yield p.a.</span>
                  <span className="tabular-nums text-default">
                    {(bondQuote.value.yieldAnnual * 100).toFixed(3)}%
                  </span>
                </div>
                {selectedBondDef && qty > 0 && bondQuote.value && (
                  <div className="col-span-2 flex justify-between border-t border-divider pt-1 mt-0.5">
                    <span className="text-muted">Notional ({qty} bonds)</span>
                    <span className="tabular-nums font-semibold text-secondary">
                      $
                      {(qty * bondQuote.value.price).toLocaleString(undefined, {
                        maximumFractionDigits: 0,
                      })}
                    </span>
                  </div>
                )}
              </section>
            )}

            <div className="rounded border border-purple-700/40 bg-purple-950/30 px-2.5 py-1.5 text-[10px] text-purple-400">
              Bond orders always use LIMIT strategy at computed clean price.
            </div>
          </>
        )}

        {isOptions && (
          <>
            <fieldset>
              <legend className="block text-xs text-muted mb-1">Option Type</legend>
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-pressed={optionType.value === "call"}
                  onClick={() => {
                    optionType.value = "call";
                    optionQuote.value = null;
                    scheduleQuoteFetch();
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded border transition-colors ${
                    optionType.value === "call"
                      ? "bg-emerald-800 border-emerald-600 text-emerald-100"
                      : "bg-panel border-divider text-label hover:border-emerald-700"
                  }`}
                >
                  CALL
                </button>
                <button
                  type="button"
                  aria-pressed={optionType.value === "put"}
                  onClick={() => {
                    optionType.value = "put";
                    optionQuote.value = null;
                    scheduleQuoteFetch();
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded border transition-colors ${
                    optionType.value === "put"
                      ? "bg-red-800 border-red-600 text-red-100"
                      : "bg-panel border-divider text-label hover:border-red-700"
                  }`}
                >
                  PUT
                </button>
              </div>
            </fieldset>

            <div>
              <label htmlFor="optionStrike" className="block text-xs text-muted mb-1">
                Strike
              </label>
              <input
                id="optionStrike"
                type="number"
                min="1"
                step="0.5"
                aria-label="Option strike price"
                title="Strike price for the option contract"
                value={optionStrike.value}
                onChange={(e) => {
                  optionStrike.value = e.target.value;
                  optionQuote.value = null;
                  scheduleQuoteFetch();
                }}
                placeholder={currentPrice ? Math.round(currentPrice).toString() : "e.g. 150"}
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="optionExpiry" className="block text-xs text-muted mb-1">
                Expiry
              </label>
              <select
                id="optionExpiry"
                aria-label="Option expiry"
                title="Time to expiry for the option contract"
                value={optionExpiry.value}
                onChange={(e) => {
                  optionExpiry.value = e.target.value;
                  optionQuote.value = null;
                  scheduleQuoteFetch();
                }}
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500"
              >
                {OPTION_EXPIRIES.map((ex) => (
                  <option key={ex.secs} value={String(ex.secs)}>
                    {ex.label}
                  </option>
                ))}
              </select>
            </div>

            {quoteFetching.value && (
              <div className="text-[10px] text-subtle text-center py-1">Pricing…</div>
            )}
            {optionQuote.value && !quoteFetching.value && (
              <section
                className="rounded bg-panel/60 border border-divider/50 px-2.5 py-2 text-[10px] grid grid-cols-2 gap-x-4 gap-y-1"
                aria-label="Option premium"
              >
                <div className="flex justify-between col-span-2">
                  <span className="text-muted">Premium</span>
                  <span className="tabular-nums font-semibold text-primary">
                    ${optionQuote.value.price.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Δ Delta</span>
                  <span className="tabular-nums text-default">
                    {optionQuote.value.greeks.delta.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Θ Theta/d</span>
                  <span className="tabular-nums text-default">
                    {optionQuote.value.greeks.theta.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">IV</span>
                  <span className="tabular-nums text-default">
                    {(optionQuote.value.impliedVol * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Spot</span>
                  <span className="tabular-nums text-default">
                    ${optionQuote.value.spotPrice.toFixed(2)}
                  </span>
                </div>
              </section>
            )}

            <div className="rounded border border-amber-700/40 bg-amber-950/30 px-2.5 py-1.5 text-[10px] text-amber-500">
              Algorithmic strategies are not available for options. All option orders use LIMIT.
            </div>
          </>
        )}

        {twoSided ? (
          <div
            data-testid="two-sided-note"
            className="rounded border border-divider bg-panel px-2.5 py-1.5 text-[11px] text-label"
          >
            Quotes both sides. Quantity is the most it may hold long or short.
          </div>
        ) : (
          <fieldset>
            <legend className="block text-xs text-muted mb-1">
              Side <span className="text-muted">(B / S)</span>
            </legend>
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="side-buy-tab"
                aria-pressed={activeSide === "BUY"}
                title="Buy, go long. Keyboard shortcut: B"
                onClick={() => {
                  dispatch(setActiveSide("BUY"));
                  dispatch(saveUiPrefs() as unknown as UnknownAction);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded border transition-colors ${
                  activeSide === "BUY"
                    ? "bg-emerald-700 border-emerald-500 text-white"
                    : "bg-panel border-divider text-label hover:border-emerald-700"
                }`}
              >
                BUY
              </button>
              <button
                type="button"
                data-testid="side-sell-tab"
                aria-pressed={activeSide === "SELL"}
                title="Sell, go short. Keyboard shortcut: S"
                onClick={() => {
                  dispatch(setActiveSide("SELL"));
                  dispatch(saveUiPrefs() as unknown as UnknownAction);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded border transition-colors ${
                  activeSide === "SELL"
                    ? "bg-red-800 border-red-600 text-red-100"
                    : "bg-panel border-divider text-label hover:border-red-700"
                }`}
              >
                SELL
              </button>
            </div>
          </fieldset>
        )}

        <div>
          <label htmlFor="quantity" className="block text-xs text-muted mb-1">
            {isOptions ? (
              <>
                Contracts <span className="text-subtle">(1 contract = 100 shares)</span>
              </>
            ) : isBond ? (
              <>
                Quantity <span className="text-subtle">(bonds)</span>
              </>
            ) : (
              <>
                Quantity <span className="text-subtle">(shares)</span>
              </>
            )}
          </label>
          <input
            id="quantity"
            {...fieldErrorProps(resolution.errors, "quantity")}
            type="number"
            min="1"
            data-testid="qty-input"
            aria-label={isOptions ? "Number of contracts" : "Order quantity in shares"}
            title={
              isOptions
                ? "Number of option contracts (1 contract = 100 shares)"
                : "Number of shares to buy or sell"
            }
            value={quantity.value}
            onChange={(e) => {
              quantity.value = e.target.value;
            }}
            placeholder="100"
            className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500 tabular-nums"
          />
        </div>

        {!isOptions && !isBond && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="limitPrice" className="text-xs text-muted">
                Limit Price
              </label>
              <div className="flex items-center gap-2">
                {currentPrice && (
                  <>
                    <span className="text-[10px] text-subtle tabular-nums" title="Live mid price">
                      mid <span className="text-label">{formatPrice(symbol, currentPrice)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        limitPrice.value = formatPrice(symbol, currentPrice);
                      }}
                      className="text-[10px] text-sky-400 hover:text-sky-300 transition-colors"
                      title="Snap limit price to current mid"
                    >
                      <Glyph g="↺" label="Snap limit price to current mid" />
                    </button>
                  </>
                )}
              </div>
            </div>
            <input
              id="limitPrice"
              {...fieldErrorProps(resolution.errors, "limitPrice")}
              type="number"
              step="0.0001"
              min="0"
              data-testid="limit-price-input"
              title="Limit price for execution"
              value={limitPrice.value}
              onChange={(e) => {
                limitPrice.value = e.target.value;
              }}
              placeholder="e.g. 150.00"
              className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>
        )}

        {!isOptions && !isBond && qty > 0 && lx > 0 && (
          <OrderPreview symbol={symbol} qty={qty} limitPx={lx} side={activeSide} />
        )}
        {isOptions && optionQuote.value && (
          <OptionPreview qty={qty} premium={optionQuote.value.price} />
        )}

        {!isOptions && !isBond && (
          <>
            <div>
              <span className="block text-xs text-muted mb-1">Time In Force</span>
              <div className="flex gap-1">
                {TIF_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.title}
                    onClick={() => {
                      tif.value = opt.value;
                    }}
                    className={`flex-1 py-1 text-[10px] font-mono rounded border transition-colors ${
                      tif.value === opt.value
                        ? "bg-divider border-muted text-primary"
                        : "bg-panel border-divider text-muted hover:border-muted"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="expiresAt" className="block text-xs text-muted mb-1">
                Duration <span className="text-subtle">(seconds)</span>
              </label>
              <input
                id="expiresAt"
                type="number"
                min="1"
                aria-label="Order duration in seconds"
                title="How long the order remains active before expiring. 300 = 5 minutes."
                value={expiresAt.value}
                onChange={(e) => {
                  expiresAt.value = e.target.value;
                }}
                className="w-full bg-panel border border-divider text-primary text-xs rounded px-2 py-1.5 focus:outline-none focus:border-emerald-500 tabular-nums"
              />
            </div>

            {isPluginStrategy(activeStrategy) && (
              <PluginStrategyParams
                strategy={activeStrategy}
                inputs={pluginInputs.value}
                errors={pluginErrors}
                onChange={(key, value) => {
                  pluginInputs.value = { ...pluginInputs.value, [key]: value };
                }}
              />
            )}
            <StrategyParams
              activeStrategy={activeStrategy}
              twapSlices={twapSlices.value}
              setTwapSlices={(v) => {
                twapSlices.value = v;
              }}
              twapCap={twapCap.value}
              setTwapCap={(v) => {
                twapCap.value = v;
              }}
              povRate={povRate.value}
              setPovRate={(v) => {
                povRate.value = v;
              }}
              povMin={povMin.value}
              setPovMin={(v) => {
                povMin.value = v;
              }}
              povMax={povMax.value}
              setPovMax={(v) => {
                povMax.value = v;
              }}
              vwapDev={vwapDev.value}
              setVwapDev={(v) => {
                vwapDev.value = v;
              }}
              vwapStart={vwapStart.value}
              setVwapStart={(v) => {
                vwapStart.value = v;
              }}
              vwapEnd={vwapEnd.value}
              setVwapEnd={(v) => {
                vwapEnd.value = v;
              }}
              icebergVisible={icebergVisible.value}
              setIcebergVisible={(v) => {
                icebergVisible.value = v;
              }}
              sniperAggression={sniperAggression.value}
              setSniperAggression={(v) => {
                sniperAggression.value = v;
              }}
              sniperMaxVenues={sniperMaxVenues.value}
              setSniperMaxVenues={(v) => {
                sniperMaxVenues.value = v;
              }}
              apUrgency={apUrgency.value}
              setApUrgency={(v) => {
                apUrgency.value = v;
              }}
              apMaxSlippageBps={apMaxSlippageBps.value}
              setApMaxSlippageBps={(v) => {
                apMaxSlippageBps.value = v;
              }}
              isUrgency={isUrgency.value}
              setIsUrgency={(v) => {
                isUrgency.value = v;
              }}
              isMaxSlippageBps={isMaxSlippageBps.value}
              setIsMaxSlippageBps={(v) => {
                isMaxSlippageBps.value = v;
              }}
              isMinSlices={isMinSlices.value}
              setIsMinSlices={(v) => {
                isMinSlices.value = v;
              }}
              isMaxSlices={isMaxSlices.value}
              setIsMaxSlices={(v) => {
                isMaxSlices.value = v;
              }}
              momentumThreshold={momentumThreshold.value}
              setMomentumThreshold={(v) => {
                momentumThreshold.value = v;
              }}
              momentumMaxTranches={momentumMaxTranches.value}
              setMomentumMaxTranches={(v) => {
                momentumMaxTranches.value = v;
              }}
              momentumShortEma={momentumShortEma.value}
              setMomentumShortEma={(v) => {
                momentumShortEma.value = v;
              }}
              momentumLongEma={momentumLongEma.value}
              setMomentumLongEma={(v) => {
                momentumLongEma.value = v;
              }}
              momentumCooldown={momentumCooldown.value}
              setMomentumCooldown={(v) => {
                momentumCooldown.value = v;
              }}
            />
          </>
        )}

        {limitWarnings.length > 0 && (
          <div
            className="rounded border border-amber-700/60 bg-amber-950/40 px-2.5 py-2 text-[10px] text-amber-400 space-y-0.5"
            role="alert"
            id={TICKET_MESSAGES_ID}
            data-testid="order-warning-msg"
          >
            {limitWarnings.map((w) => (
              <div key={w}>
                <Glyph g="⚠" /> {w}
              </div>
            ))}
          </div>
        )}

        {aiText.value !== null && (
          <AiOrderNotice
            text={aiText.value}
            confirmed={aiConfirmed.value}
            onConfirm={(confirmed) => {
              aiConfirmed.value = confirmed;
            }}
          />
        )}

        <button
          type="submit"
          data-testid="submit-order-btn"
          disabled={!isValid || submitting.value}
          title={
            !isValid && isOptions && !optionQuote.value
              ? "Enter a strike and wait for the premium to load"
              : !isValid && isBond && !bondQuote.value
                ? "Select a bond and wait for the price to load"
                : limitWarnings.length > 0
                  ? `Order blocked: ${limitWarnings[0]}`
                  : needsAiConfirm
                    ? "Tick the box to confirm you have checked this order"
                    : isValid
                      ? `Submit order, keyboard shortcut: Ctrl+Enter`
                      : "Fill in all required fields to submit"
          }
          aria-label={
            isValid
              ? isOptions
                ? `Submit ${activeSide} option for ${qty} ${
                    optionType.value === "call" ? "CALL" : "PUT"
                  } on ${symbol} strike ${optionStrikeNum}`
                : isBond
                  ? `Submit ${activeSide} bond order for ${qty}× ${bondSymbol.value}`
                  : twoSided
                    ? `Submit market-making order for up to ${qty} shares of ${symbol}`
                    : `Submit ${activeSide} order for ${qty} shares of ${symbol} at $${lx}`
              : "Submit order (form incomplete)"
          }
          className={`w-full py-2.5 rounded text-xs font-semibold uppercase tracking-wider transition-colors ${
            twoSided
              ? "bg-sky-700 hover:brightness-90 disabled:bg-sky-900/50 text-white"
              : activeSide === "BUY"
                ? "bg-emerald-700 hover:brightness-90 disabled:bg-emerald-900/50 text-white"
                : "bg-red-700 hover:bg-red-600 disabled:bg-red-900/50 text-white"
          } disabled:cursor-not-allowed`}
        >
          {submitting.value
            ? "Submitting…"
            : isOptions
              ? `${activeSide} ${qty}× ${symbol} ${
                  optionStrikeNum > 0 ? `$${optionStrikeNum}` : ""
                }${optionType.value.toUpperCase()}${
                  optionQuote.value ? ` · $${(qty * 100 * optionQuote.value.price).toFixed(0)}` : ""
                }`
              : isBond
                ? `${activeSide} ${qty}× ${bondSymbol.value}${
                    bondQuote.value
                      ? ` · $${(qty * bondQuote.value.price).toLocaleString(undefined, {
                          maximumFractionDigits: 0,
                        })}`
                      : ""
                  }`
                : twoSided
                  ? `Quote ${symbol} · max ${qty}`
                  : `${activeSide} ${symbol}${
                      qty > 0 && lx > 0
                        ? ` · $${(qty * lx).toLocaleString(undefined, {
                            maximumFractionDigits: 0,
                          })}`
                        : ""
                    }`}
        </button>

        <p
          className={`text-xs text-center min-h-4 ${
            feedback.value
              ? feedback.value.ok
                ? "text-emerald-400"
                : "text-red-400"
              : "text-transparent"
          }`}
          aria-live="polite"
          aria-atomic="true"
        >
          {feedback.value?.msg ?? "\u00a0"}
        </p>
      </form>
    </div>
  );
}
