import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type {
  CreateProductPayload,
  ProductLegPayload,
  ProductState,
} from "@veta/frontend/components/ProductBuilder/api.ts";

export type { ProductState };

export interface ProductLeg {
  legId: string;
  type: "equity" | "bond" | "option";
  symbol: string;
  weight: number;
  quantity?: number;
  estimatedPrice?: number;
  isin?: string;
}

export interface Product {
  productId: string;
  name: string;
  description: string;
  state: ProductState;
  legs: ProductLeg[];
  targetNotional: number;
  currency: string;
  createdBy: string;
  issuedAt?: number;
  soldTo?: string;
  rfqId?: string;
  createdAt: number;
  updatedAt: number;
}

export const productsApi = createApi({
  reducerPath: "productsApi",
  baseQuery: fetchBaseQuery({ baseUrl: "/api/gateway/products", credentials: "include" }),
  tagTypes: ["Product"],
  endpoints: (builder) => ({
    listProducts: builder.query<Product[], { state: ProductState } | undefined>({
      query: (filter) => (filter ? `?state=${encodeURIComponent(filter.state)}` : ""),
      transformResponse: (raw: unknown) => (Array.isArray(raw) ? (raw as Product[]) : []),
      providesTags: ["Product"],
    }),
    createProduct: builder.mutation<Pick<Product, "productId" | "state">, CreateProductPayload>({
      query: (body) => ({ url: "", method: "POST", body }),
      invalidatesTags: ["Product"],
    }),
    updateProductLegs: builder.mutation<
      Pick<Product, "productId" | "state">,
      { productId: string; legs: ProductLegPayload[] }
    >({
      query: ({ productId, legs }) => ({
        url: `/${productId}/legs`,
        method: "PUT",
        body: { legs },
      }),
      invalidatesTags: ["Product"],
    }),
    transitionProduct: builder.mutation<
      Pick<Product, "productId" | "state">,
      { productId: string; action: string }
    >({
      query: ({ productId, action }) => ({
        url: `/${productId}/${action}`,
        method: "PUT",
        body: {},
      }),
      invalidatesTags: ["Product"],
    }),
    sellProduct: builder.mutation<
      Pick<Product, "productId" | "state">,
      { productId: string; soldTo: string; rfqId: string }
    >({
      query: ({ productId, soldTo, rfqId }) => ({
        url: `/${productId}/sell`,
        method: "PUT",
        body: { soldTo, rfqId },
      }),
      invalidatesTags: ["Product"],
    }),
    unwindProduct: builder.mutation<Pick<Product, "productId" | "state">, { productId: string }>({
      query: ({ productId }) => ({
        url: `/${productId}/unwind`,
        method: "PUT",
        body: {},
      }),
      invalidatesTags: ["Product"],
    }),
  }),
});

export const {
  useListProductsQuery,
  // fallow-ignore-next-line unused-export
  useCreateProductMutation,
  // fallow-ignore-next-line unused-export
  useUpdateProductLegsMutation,
  // fallow-ignore-next-line unused-export
  useTransitionProductMutation,
  useSellProductMutation,
  useUnwindProductMutation,
} = productsApi;
