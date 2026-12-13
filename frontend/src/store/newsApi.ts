import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { NewsItem } from "./newsSlice.ts";

const NEWS_AGGREGATOR_BASE =
  (import.meta.env?.VITE_NEWS_AGGREGATOR_URL as string | undefined) ??
  "/api/gateway/api/news-aggregator";

export interface SourceHealth {
  lastSuccess: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  itemCount: number;
}

export interface NewsSource {
  id: string;
  label: string;
  rssTemplate?: string;
  enabled: boolean;
  symbolSpecific: boolean;
  apiKeyConfigured: boolean;
  health: SourceHealth;
}

interface CreateNewsSourcePayload {
  label: string;
  rssTemplate: string;
  symbolSpecific: boolean;
  enabled: boolean;
  apiKey?: string;
}

interface UpdateNewsSourcePayload {
  id: string;
  label?: string;
  rssTemplate?: string;
  symbolSpecific?: boolean;
  enabled?: boolean;
  apiKey?: string | null;
}

export interface TestSourceResult {
  ok: boolean;
  itemCount: number;
  url: string;
}

export const newsApi = createApi({
  reducerPath: "newsApi",
  baseQuery: fetchBaseQuery({ baseUrl: NEWS_AGGREGATOR_BASE }),
  tagTypes: ["NewsSources"],
  endpoints: (builder) => ({
    getNewsBySymbol: builder.query<NewsItem[], { symbol: string; limit?: number }>({
      query: ({ symbol, limit = 50 }) =>
        `/news?symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
    }),
    getNewsSources: builder.query<NewsSource[], void>({
      query: () => "/sources",
      transformResponse: (response: NewsSource[] | null): NewsSource[] => response ?? [],
      providesTags: ["NewsSources"],
    }),
    toggleNewsSource: builder.mutation<NewsSource, string>({
      query: (id) => ({
        url: `/sources/${encodeURIComponent(id)}/toggle`,
        method: "POST",
      }),
      invalidatesTags: ["NewsSources"],
    }),
    createNewsSource: builder.mutation<NewsSource, CreateNewsSourcePayload>({
      query: (body) => ({
        url: "/sources",
        method: "POST",
        body,
      }),
      invalidatesTags: ["NewsSources"],
    }),
    updateNewsSource: builder.mutation<NewsSource, UpdateNewsSourcePayload>({
      query: ({ id, ...body }) => ({
        url: `/sources/${encodeURIComponent(id)}`,
        method: "PUT",
        body,
      }),
      invalidatesTags: ["NewsSources"],
    }),
    deleteNewsSource: builder.mutation<void, string>({
      query: (id) => ({
        url: `/sources/${encodeURIComponent(id)}`,
        method: "DELETE",
      }),
      invalidatesTags: ["NewsSources"],
    }),
    testNewsSource: builder.mutation<TestSourceResult, string>({
      query: (id) => ({
        url: `/sources/${encodeURIComponent(id)}/test`,
        method: "POST",
      }),
    }),
  }),
});

export const {
  useGetNewsBySymbolQuery,
  useGetNewsSourcesQuery,
  useToggleNewsSourceMutation,
  useCreateNewsSourceMutation,
  useUpdateNewsSourceMutation,
  useDeleteNewsSourceMutation,
  useTestNewsSourceMutation,
} = newsApi;
