import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  NewRatesRfq,
  RatesDealer,
  RatesRfq,
  RfqActionRequest,
} from "@veta/frontend/types/ratesRfq.ts";

/** Rates RFQs; the gateway adds who is asking, so no actor is sent from here. */
export const ratesRfqApi = createApi({
  reducerPath: "ratesRfqApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/rates/rfq", credentials: "include" }),
  tagTypes: ["RatesRfqs"],
  endpoints: (builder) => ({
    listRatesDealers: builder.query<RatesDealer[], void>({
      query: () => "/dealers",
      transformResponse: (raw: { dealers: RatesDealer[] }) => raw.dealers,
    }),
    listRatesRfqs: builder.query<RatesRfq[], void>({
      query: () => "",
      transformResponse: (raw: { rfqs: RatesRfq[] }) => raw.rfqs,
      providesTags: ["RatesRfqs"],
    }),
    sendRatesRfq: builder.mutation<RatesRfq, NewRatesRfq>({
      query: (body) => ({ url: "", method: "POST", body }),
      invalidatesTags: ["RatesRfqs"],
    }),
    actOnRatesRfq: builder.mutation<RatesRfq, RfqActionRequest>({
      query: ({ rfqId, action, body }) => ({
        url: `/${encodeURIComponent(rfqId)}/${action}`,
        method: "POST",
        body: body ?? {},
      }),
      invalidatesTags: ["RatesRfqs"],
    }),
  }),
});

export const {
  useListRatesDealersQuery,
  useListRatesRfqsQuery,
  useSendRatesRfqMutation,
  useActOnRatesRfqMutation,
} = ratesRfqApi;
