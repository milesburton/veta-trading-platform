import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  BookTradeRequest,
  RatesCatalogue,
  RatesPositions,
  RatesQuote,
  RatesTrade,
} from "@veta/frontend/types/ratesBook.ts";

export const ratesBookApi = createApi({
  reducerPath: "ratesBookApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/rates", credentials: "include" }),
  tagTypes: ["RatesTrades"],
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
  }),
});

export const {
  useGetRatesCatalogueQuery,
  usePriceRatesProductMutation,
  useBookRatesTradeMutation,
  useListRatesTradesQuery,
  useGetRatesPositionsQuery,
  useCancelRatesTradeMutation,
} = ratesBookApi;
