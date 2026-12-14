import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { MarketPhase } from "@veta/frontend/domain/market/marketSession.ts";
import type { MarketCalendar } from "@veta/frontend/types/marketCalendar.ts";
import type { MarketHoursAssetClass, MarketHoursConfig } from "@veta/frontend/types/marketHours.ts";
import { z } from "zod";

interface LoadTestRequest {
  orderCount: number;
  strategy: string;
  symbols: string[];
}

export interface LoadTestResult {
  submitted: number;
  symbols: string[];
  strategy: string;
  elapsedMs: number;
}

interface DemoDayRequest {
  scenario: string;
}

export interface DemoDayResult {
  submitted: number;
  scenario: string;
  elapsedMs: number;
}

interface LoadGenConfig {
  ratePerSecond: number;
  strategyMix: ReadonlyArray<{ strategy: string; weight: number }>;
  symbols: ReadonlyArray<string>;
  userIds: ReadonlyArray<string>;
  sizeMin: number;
  sizeMax: number;
  autoStopAfterMs: number;
}

interface LoadGenStatus {
  running: boolean;
  startedAt: number | null;
  stopAt: number | null;
  config: LoadGenConfig | null;
  ordersSent: number;
  ordersFailed: number;
  lastTickAt: number | null;
  lastError: string | null;
}

interface LoadGenStartRequest {
  ratePerSecond?: number;
  symbols?: string[];
  sizeMin?: number;
  sizeMax?: number;
  autoStopAfterMs?: number;
  strategyMix?: ReadonlyArray<{ strategy: string; weight: number }>;
}

const MARKET_PHASE_CODES = [
  "PRE_OPEN",
  "OPENING_AUCTION",
  "CONTINUOUS",
  "CLOSING_AUCTION",
  "HALTED",
  "CLOSED",
  "PRE_MARKET",
  "AFTER_HOURS",
] as const satisfies readonly MarketPhase[];

const AssetClassMarketHoursSchema = z.object({
  calendarLabel: z.string(),
  isOpen: z.boolean(),
  phase: z.string(),
  phaseCode: z.enum(MARKET_PHASE_CODES).optional(),
  allowOutOfHoursOverride: z.boolean(),
});

const MarketHoursConfigSchema = z.object({
  assetClasses: z.object({
    equity: AssetClassMarketHoursSchema,
    fx: AssetClassMarketHoursSchema,
    commodity: AssetClassMarketHoursSchema,
    bond: AssetClassMarketHoursSchema,
  }),
});

const MarketCalendarSchema = z.object({
  venues: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      timezone: z.string(),
      today: z.iso.date(),
      coveredThrough: z.iso.date(),
      closures: z.array(
        z.object({ date: z.iso.date(), name: z.string(), closesAt: z.string().optional() })
      ),
    })
  ),
});

interface UpdateMarketHoursRequest {
  assetClass?: MarketHoursAssetClass;
  allowOutOfHours: boolean;
}

export type BugCategory = "ui" | "data" | "auth" | "performance" | "other";
export type TicketKind = "bug" | "feature" | "comment";

interface BugReportRequest {
  kind?: TicketKind;
  title: string;
  description: string;
  category?: BugCategory;
  url?: string;
  attachments?: string[];
}

interface AttachmentPresignRequest {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

interface AttachmentPresignResponse {
  postUrl: string;
  formFields: Record<string, string>;
  objectUrl: string;
  objectKey: string;
  expiresAt: number;
}

interface BugReportResponse {
  ok: boolean;
  discordDelivered?: boolean;
  ticket?: {
    created: boolean;
    issueNumber: number | null;
    url: string | null;
    reason: string | null;
  };
  error?: string;
}

export const gatewayApi = createApi({
  reducerPath: "gatewayApi",
  tagTypes: ["MarketHours", "SyntheticInstruments"],
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_GATEWAY_URL ?? "/api/gateway",
    credentials: "include",
  }),
  endpoints: (builder) => ({
    getMarketHours: builder.query<MarketHoursConfig, void>({
      query: () => "/admin/market-hours",
      providesTags: ["MarketHours"],
    }),
    getMarketHoursMode: builder.query<MarketHoursConfig, void>({
      query: () => "/market-hours",
      transformResponse: (body: unknown) => MarketHoursConfigSchema.parse(body),
      providesTags: ["MarketHours"],
    }),
    getMarketCalendar: builder.query<MarketCalendar, void>({
      query: () => "/market-calendar",
      transformResponse: (body: unknown) => MarketCalendarSchema.parse(body),
    }),
    updateMarketHours: builder.mutation<MarketHoursConfig, UpdateMarketHoursRequest>({
      query: (body) => ({
        url: "/admin/market-hours",
        method: "PUT",
        body,
      }),
      invalidatesTags: ["MarketHours"],
    }),
    getSyntheticInstruments: builder.query<{ enabled: boolean }, void>({
      query: () => "/admin/synthetic-instruments",
      providesTags: ["SyntheticInstruments"],
    }),
    updateSyntheticInstruments: builder.mutation<{ enabled: boolean }, { enabled: boolean }>({
      query: (body) => ({
        url: "/admin/synthetic-instruments",
        method: "PUT",
        body,
      }),
      invalidatesTags: ["SyntheticInstruments"],
    }),
    runLoadTest: builder.mutation<LoadTestResult, LoadTestRequest>({
      query: (body) => ({
        url: "/load-test",
        method: "POST",
        body,
      }),
    }),
    runDemoDay: builder.mutation<DemoDayResult, DemoDayRequest>({
      query: (body) => ({
        url: "/demo-day",
        method: "POST",
        body,
      }),
    }),
    startLoadGen: builder.mutation<LoadGenStatus, LoadGenStartRequest>({
      query: (body) => ({
        url: "/load-gen/start",
        method: "POST",
        body,
      }),
    }),
    stopLoadGen: builder.mutation<LoadGenStatus, void>({
      query: () => ({
        url: "/load-gen/stop",
        method: "POST",
      }),
    }),
    getLoadGenStatus: builder.query<LoadGenStatus, void>({
      query: () => "/load-gen/status",
    }),
    submitBugReport: builder.mutation<BugReportResponse, BugReportRequest>({
      query: (body) => ({
        url: "/bug-report",
        method: "POST",
        body,
      }),
    }),
    presignTicketAttachment: builder.mutation<AttachmentPresignResponse, AttachmentPresignRequest>({
      query: (body) => ({
        url: "/ticket-attachments/presign",
        method: "POST",
        body,
      }),
    }),
    getJournal: builder.query<JournalEntry[], { limit?: number } | undefined>({
      query: (args) => `/api/journal/journal?limit=${args?.limit ?? 50}`,
      transformResponse: (raw: { entries?: JournalEntry[] } | JournalEntry[]) =>
        Array.isArray(raw) ? raw : (raw.entries ?? []),
    }),
    queryLogs: builder.query<LogQueryResponse, LogQueryParams>({
      query: ({ since, service, level, q, limit = 300 }) => {
        const params = new URLSearchParams({ since, limit: String(limit) });
        if (service && service !== "all") params.set("service", service);
        if (level && level !== "all") params.set("level", level);
        if (q && q.trim()) params.set("q", q.trim());
        return `/logs/query?${params.toString()}`;
      },
    }),
    getTransactionReport: builder.query<TransactionReportResponse, { date: string }>({
      query: ({ date }) => `/reports/transactions?date=${encodeURIComponent(date)}`,
    }),
    getIntelligenceReplay: builder.mutation<
      ReplayFrame[],
      { symbol: string; from: number; to: number }
    >({
      query: (body) => ({
        url: "/intelligence/replay",
        method: "POST",
        body,
      }),
    }),
  }),
});

// fallow-ignore-next-line unused-type
export interface JournalEntry {
  id: number;
  event_type: string;
  ts: number;
  algo: string | null;
  instrument: string | null;
  side: string | null;
  order_id: string | null;
  quantity: number | null;
  limit_price: number | null;
  fill_price: number | null;
  filled_qty: number | null;
  market_price: number | null;
}

export interface LogLine {
  ts: number;
  service: string;
  level: string;
  message: string;
  trace_id?: string;
  raw: string;
}

export interface LogQueryParams {
  since: string;
  service?: string;
  level?: string;
  q?: string;
  limit?: number;
}

export interface LogQueryResponse {
  lines: LogLine[];
  source: "loki" | "ring-buffer";
  lokiConfigured: boolean;
  ringSize: number;
}

// fallow-ignore-next-line unused-type
export interface TransactionReportRow {
  transactionReference: string;
  tradingDateTime: string;
  instrumentId: string;
  buyerCode: string;
  sellerCode: string;
  quantity: number;
  price: number;
  venueMic: string | null;
  algoIndicator: boolean;
}

// fallow-ignore-next-line unused-type
export interface TransactionReportResponse {
  date: string;
  count: number;
  unsupportedFields: string[];
  reports: TransactionReportRow[];
}

export interface ReplayFrame {
  ts: number;
  close: number;
  signal: { score: number; direction: string; confidence: number };
}

export const {
  useGetSyntheticInstrumentsQuery,
  useUpdateSyntheticInstrumentsMutation,
  useGetMarketHoursQuery,
  useGetMarketCalendarQuery,
  useGetMarketHoursModeQuery,
  useUpdateMarketHoursMutation,
  useRunLoadTestMutation,
  useRunDemoDayMutation,
  useStartLoadGenMutation,
  useStopLoadGenMutation,
  useGetLoadGenStatusQuery,
  useSubmitBugReportMutation,
  usePresignTicketAttachmentMutation,
  useGetJournalQuery,
  useQueryLogsQuery,
  useGetTransactionReportQuery,
  useGetIntelligenceReplayMutation,
} = gatewayApi;
