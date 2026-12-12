import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  DataSource,
  OverridesResponse,
  RealSignal,
  RealSignalCategory,
} from "@veta/frontend/types/marketData.ts";

export interface SignalsQuery {
  symbol?: string;
  category?: RealSignalCategory;
  limit?: number;
}

export const marketDataApi = createApi({
  reducerPath: "marketDataApi",
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_GATEWAY_URL ?? "/api/gateway",
    credentials: "include",
  }),
  tagTypes: ["Overrides", "Sources", "Signals"],
  endpoints: (builder) => ({
    getSources: builder.query<DataSource[], void>({
      query: () => "/market-data/sources",
      providesTags: ["Sources"],
    }),
    getOverrides: builder.query<OverridesResponse, void>({
      query: () => "/market-data/overrides",
      providesTags: ["Overrides"],
    }),
    setOverrides: builder.mutation<OverridesResponse, Record<string, string>>({
      query: (overrides) => ({
        url: "/market-data/overrides",
        method: "PUT",
        body: { overrides },
      }),
      invalidatesTags: ["Overrides"],
    }),
    toggleFeed: builder.mutation<DataSource[], string>({
      query: (sourceId) => ({
        url: `/market-data/sources/${sourceId}/toggle`,
        method: "POST",
      }),
      invalidatesTags: ["Sources"],
    }),
    getSignals: builder.query<RealSignal[], SignalsQuery>({
      query: ({ symbol, category, limit = 100 } = {}) => {
        const params = new URLSearchParams();
        if (symbol) params.set("symbol", symbol);
        if (category) params.set("category", category);
        params.set("limit", String(limit));
        return `/market-data/signals?${params.toString()}`;
      },
      providesTags: ["Signals"],
    }),
    refreshSignals: builder.mutation<{ status: string }, void>({
      query: () => ({ url: "/market-data/signals/refresh", method: "POST" }),
      invalidatesTags: ["Signals"],
    }),
  }),
});

export const {
  useGetSourcesQuery,
  useGetOverridesQuery,
  useSetOverridesMutation,
  useToggleFeedMutation,
  useGetSignalsQuery,
  useRefreshSignalsMutation,
} = marketDataApi;
