import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  BondPosition,
  BondPriceRequest,
  BondPriceResponse,
  DurationLadderResponse,
  GreeksSurfaceResponse,
  OptionQuoteRequest,
  OptionQuoteResponse,
  PriceFanResponse,
  RateOptionRequest,
  RateOptionResponse,
  RateOptionStrategyRequest,
  RateOptionStrategyResponse,
  RecommendationRequest,
  RecommendationResponse,
  ScenarioRequest,
  ScenarioResponse,
  SpreadAnalysisRequest,
  SpreadAnalysisResponse,
  VolProfileResponse,
  VolSurfaceResponse,
  YieldCurveRequest,
  YieldCurveResponse,
} from "@veta/frontend/types/analytics.ts";

export const analyticsApi = createApi({
  reducerPath: "analyticsApi",
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_GATEWAY_URL ?? "/api/gateway",
    credentials: "include",
  }),
  endpoints: (builder) => ({
    getQuote: builder.mutation<OptionQuoteResponse, OptionQuoteRequest>({
      query: (body) => ({
        url: "/analytics/quote",
        method: "POST",
        body,
      }),
    }),
    getScenario: builder.mutation<ScenarioResponse, ScenarioRequest>({
      query: (body) => ({
        url: "/analytics/scenario",
        method: "POST",
        body,
      }),
    }),
    getRecommendations: builder.mutation<RecommendationResponse, RecommendationRequest>({
      query: (body) => ({
        url: "/analytics/recommend",
        method: "POST",
        body,
      }),
    }),
    getGreeksSurface: builder.query<GreeksSurfaceResponse, { symbol: string; expirySecs?: number }>(
      {
        query: ({ symbol, expirySecs = 30 * 86_400 }) =>
          `/analytics/greeks-surface/${encodeURIComponent(symbol)}?expirySecs=${expirySecs}`,
      }
    ),
    getVolProfile: builder.query<VolProfileResponse, string>({
      query: (symbol) => `/analytics/vol-profile/${encodeURIComponent(symbol)}`,
    }),
    getBondPrice: builder.mutation<BondPriceResponse, BondPriceRequest>({
      query: (body) => ({
        url: "/analytics/bond-price",
        method: "POST",
        body,
      }),
    }),
    getYieldCurve: builder.mutation<YieldCurveResponse, YieldCurveRequest>({
      query: (body) => ({
        url: "/analytics/yield-curve",
        method: "POST",
        body,
      }),
    }),
    getPriceFan: builder.query<
      PriceFanResponse,
      { symbol: string; steps?: number; stepSecs?: number; paths?: number }
    >({
      query: ({ symbol, steps = 24, stepSecs = 3600, paths = 500 }) =>
        `/analytics/price-fan/${encodeURIComponent(
          symbol
        )}?steps=${steps}&stepSecs=${stepSecs}&paths=${paths}`,
    }),
    getSpreadAnalysis: builder.mutation<SpreadAnalysisResponse, SpreadAnalysisRequest>({
      query: (body) => ({
        url: "/analytics/spread-analysis",
        method: "POST",
        body,
      }),
    }),
    getDurationLadder: builder.mutation<DurationLadderResponse, { positions: BondPosition[] }>({
      query: (body) => ({
        url: "/analytics/duration-ladder",
        method: "POST",
        body,
      }),
    }),
    getRateOption: builder.mutation<RateOptionResponse, RateOptionRequest>({
      query: (body) => ({
        url: "/analytics/rate-option",
        method: "POST",
        body,
      }),
    }),
    getRateOptionStrategy: builder.mutation<RateOptionStrategyResponse, RateOptionStrategyRequest>({
      query: (body) => ({
        url: "/analytics/rate-option-strategy",
        method: "POST",
        body,
      }),
    }),
    getVolSurface: builder.query<VolSurfaceResponse, string>({
      query: (symbol) => `/analytics/vol-surface/${encodeURIComponent(symbol)}`,
    }),
  }),
});

export const {
  useGetQuoteMutation,
  useGetScenarioMutation,
  useGetRecommendationsMutation,
  useGetGreeksSurfaceQuery,
  useGetVolProfileQuery,
  useGetBondPriceMutation,
  useGetYieldCurveMutation,
  useGetPriceFanQuery,
  useGetSpreadAnalysisMutation,
  useGetDurationLadderMutation,
  useGetRateOptionMutation,
  useGetRateOptionStrategyMutation,
  useGetVolSurfaceQuery,
} = analyticsApi;
