import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { OrderSide } from "@veta/frontend/types.ts";
import type { SellSideRfq } from "@veta/frontend/components/rfq/shared.ts";

interface SubmitRfqPayload {
  clientUserId: string;
  asset: string;
  side: OrderSide;
  quantity: number;
  limitPrice?: number;
}

interface SubmitRfqResponse {
  rfqId: string;
}

export const rfqApi = createApi({
  reducerPath: "rfqApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/rfq", credentials: "include" }),
  tagTypes: ["Rfq"],
  endpoints: (builder) => ({
    listRfqs: builder.query<SellSideRfq[], string | undefined>({
      query: (userId) =>
        userId ? `/sellside?userId=${encodeURIComponent(userId)}` : "/sellside",
      transformResponse: (raw: { rfqs: SellSideRfq[] } | SellSideRfq[]) =>
        Array.isArray(raw) ? raw : (raw.rfqs ?? []),
      providesTags: ["Rfq"],
    }),
    submitRfq: builder.mutation<SubmitRfqResponse, SubmitRfqPayload>({
      query: (body) => ({ url: "/sellside", method: "POST", body }),
      invalidatesTags: ["Rfq"],
    }),
    routeRfq: builder.mutation<void, { rfqId: string; salesUserId: string }>({
      query: ({ rfqId, salesUserId }) => ({
        url: `/sellside/${rfqId}/route`,
        method: "PUT",
        body: { salesUserId },
      }),
      invalidatesTags: ["Rfq"],
    }),
    markupRfq: builder.mutation<void, { rfqId: string; salesUserId: string; markupBps: number }>({
      query: ({ rfqId, salesUserId, markupBps }) => ({
        url: `/sellside/${rfqId}/markup`,
        method: "PUT",
        body: { salesUserId, markupBps },
      }),
      invalidatesTags: ["Rfq"],
    }),
    confirmRfq: builder.mutation<void, { rfqId: string; clientUserId: string }>({
      query: ({ rfqId, clientUserId }) => ({
        url: `/sellside/${rfqId}/confirm`,
        method: "PUT",
        body: { clientUserId },
      }),
      invalidatesTags: ["Rfq"],
    }),
    rejectRfq: builder.mutation<void, { rfqId: string; rejectedBy: string; reason?: string }>({
      query: ({ rfqId, rejectedBy, reason = "client_rejected" }) => ({
        url: `/sellside/${rfqId}/reject`,
        method: "PUT",
        body: { rejectedBy, reason },
      }),
      invalidatesTags: ["Rfq"],
    }),
  }),
});

export const {
  useListRfqsQuery,
  useSubmitRfqMutation,
  useRouteRfqMutation,
  useMarkupRfqMutation,
  useConfirmRfqMutation,
  useRejectRfqMutation,
} = rfqApi;
