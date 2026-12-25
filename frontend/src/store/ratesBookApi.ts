import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  BookTradeRequest,
  LifecycleSummary,
  RatesCatalogue,
  RatesConfirmation,
  RatesPositions,
  RatesQuote,
  RatesTrade,
} from "@veta/frontend/types/ratesBook.ts";

export const ratesBookApi = createApi({
  reducerPath: "ratesBookApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/rates", credentials: "include" }),
  tagTypes: ["RatesTrades", "RatesConfirmation"],
  endpoints: (builder) => ({
    getRatesCatalogue: builder.query<RatesCatalogue, void>({ query: () => "/catalogue" }),
    priceRatesProduct: builder.mutation<RatesQuote, BookTradeRequest>({
      query: (body) => ({ url: "/price", method: "POST", body }),
    }),
    bookRatesTrade: builder.mutation<{ trades: RatesTrade[] }, BookTradeRequest>({
      query: (body) => ({ url: "/trades", method: "POST", body }),
      invalidatesTags: ["RatesTrades"],
    }),
    listRatesTrades: builder.query<RatesTrade[], void>({
      query: () => "/trades",
      transformResponse: (raw: { trades: RatesTrade[] }) => raw.trades,
      providesTags: ["RatesTrades"],
    }),
    getRatesPositions: builder.query<RatesPositions, void>({
      query: () => "/positions",
      providesTags: ["RatesTrades"],
    }),
    cancelRatesTrade: builder.mutation<RatesTrade, string>({
      query: (tradeId) => ({ url: `/trades/${encodeURIComponent(tradeId)}/cancel`, method: "PUT" }),
      invalidatesTags: ["RatesTrades"],
    }),
    getRatesConfirmation: builder.query<RatesConfirmation, string>({
      query: (tradeId) => `/trades/${encodeURIComponent(tradeId)}/confirmation`,
      providesTags: ["RatesConfirmation"],
    }),
    affirmRatesConfirmation: builder.mutation<RatesTrade, string>({
      query: (tradeId) => ({
        url: `/trades/${encodeURIComponent(tradeId)}/confirmation/affirm`,
        method: "PUT",
        body: {},
      }),
      invalidatesTags: ["RatesTrades", "RatesConfirmation"],
    }),
    runRatesLifecycle: builder.mutation<LifecycleSummary, { asOf?: string }>({
      query: (body) => ({ url: "/lifecycle/run", method: "POST", body }),
      invalidatesTags: ["RatesTrades", "RatesConfirmation"],
    }),
  }),
});

export const {
  useGetRatesCatalogueQuery,
  usePriceRatesProductMutation,
  useBookRatesTradeMutation,
  useListRatesTradesQuery,
  useGetRatesPositionsQuery,
  useCancelRatesTradeMutation,
  useGetRatesConfirmationQuery,
  useAffirmRatesConfirmationMutation,
  useRunRatesLifecycleMutation,
} = ratesBookApi;
