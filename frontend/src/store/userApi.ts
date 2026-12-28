import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { AuthUser, TradingLimits } from "./authSlice.ts";

interface OAuthAuthorizeRequest {
  client_id: string;
  username: string;
  password: string;
  redirect_uri: string;
  response_type: "code";
  scope: string;
  code_challenge: string;
  code_challenge_method: "S256";
}

interface OAuthAuthorizeResponse {
  code: string;
  redirect_uri: string;
  expires_in: number;
  scope: string;
  token_type: "none";
}

interface OAuthTokenRequest {
  client_id: string;
  code: string;
  grant_type: "authorization_code";
  redirect_uri: string;
  code_verifier: string;
}

interface OAuthTokenResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  scope: string;
  user: AuthUser;
}

export interface UserRow {
  id: string;
  name: string;
  role: string;
  avatar_emoji: string;
}

export interface UserLimits extends TradingLimits {
  userId: string;
}

interface ChangePasswordRequest {
  userId: string;
  currentPassword?: string;
  newPassword: string;
}

interface UpdateLimitsRequest {
  userId: string;
  max_order_qty: number;
  max_daily_notional: number;
  allowed_strategies: string[];
}

export const userApi = createApi({
  reducerPath: "userApi",
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_USER_SERVICE_URL ?? "/api/gateway/api/user-service",
    credentials: "include",
  }),
  tagTypes: ["UserLimits", "PasswordStatus", "SessionExpiry"],
  endpoints: (builder) => ({
    authorizeOAuth: builder.mutation<OAuthAuthorizeResponse, OAuthAuthorizeRequest>({
      query: (body) => ({
        url: "/oauth/authorize",
        method: "POST",
        body,
      }),
    }),
    exchangeOAuthCode: builder.mutation<OAuthTokenResponse, OAuthTokenRequest>({
      query: (body) => ({
        url: "/oauth/token",
        method: "POST",
        body,
      }),
    }),
    logout: builder.mutation<void, void>({
      query: () => ({
        url: "/sessions",
        method: "DELETE",
      }),
    }),
    // Public/anonymous sign-in. Server creates an ephemeral guest-<hex> user
    // with role=guest, returns a session cookie. Gated by PUBLIC_GUEST_TRADING
    // on the server; returns 403 if disabled. Guest orders are rate-limited
    // per-IP by the gateway.
    loginAsGuest: builder.mutation<OAuthTokenResponse, void>({
      query: () => ({
        url: "/oauth/guest",
        method: "POST",
      }),
    }),
    getUsers: builder.query<UserRow[], void>({
      query: () => "/users",
      transformResponse: (response: UserRow[] | null): UserRow[] => response ?? [],
    }),
    getUserLimits: builder.query<UserLimits, string>({
      query: (userId) => `/users/${encodeURIComponent(userId)}/limits`,
      providesTags: (_result, _error, userId) => [{ type: "UserLimits", id: userId }],
    }),
    updateUserLimits: builder.mutation<UserLimits, UpdateLimitsRequest>({
      query: ({ userId, ...body }) => ({
        url: `/users/${encodeURIComponent(userId)}/limits`,
        method: "PUT",
        body,
      }),
      invalidatesTags: (_result, _error, { userId }) => [{ type: "UserLimits", id: userId }],
    }),
    // When the session ends; the app warns before then (WCAG 2.2.1).
    getSessionExpiry: builder.query<{ expiresAt: string } | null, void>({
      query: () => "/sessions/expiry",
      providesTags: ["SessionExpiry"],
    }),
    extendSession: builder.mutation<{ expiresAt: string }, void>({
      query: () => ({ url: "/sessions/extend", method: "POST" }),
      invalidatesTags: ["SessionExpiry"],
    }),
    getPasswordStatus: builder.query<{ changeable: string[] }, void>({
      query: () => "/users/password-status",
      providesTags: ["PasswordStatus"],
    }),
    changePassword: builder.mutation<{ success: boolean }, ChangePasswordRequest>({
      query: ({ userId, ...body }) => ({
        url: `/users/${encodeURIComponent(userId)}/password`,
        method: "PUT",
        body,
      }),
    }),
    getDemoPersonas: builder.query<{ personas: DemoPersona[] }, void>({
      query: () => "/personas",
    }),
    getOidcConfig: builder.query<{ enabled: boolean }, void>({
      query: () => "/oauth/oidc/config",
    }),
    startOidcSignIn: builder.mutation<{ authorization_url: string }, void>({
      query: () => ({
        url: "/oauth/oidc/start",
        method: "POST",
      }),
    }),
    completeOidcSignIn: builder.mutation<OAuthTokenResponse, { code: string; state: string }>({
      query: (body) => ({
        url: "/oauth/oidc/callback",
        method: "POST",
        body,
      }),
    }),
  }),
});

export interface DemoPersona {
  id: string;
  name: string;
  role: string;
  avatar_emoji: string;
  description: string;
  trading_style: string | null;
  primary_desk: string | null;
  allowed_strategies: string[];
  max_order_qty: number;
  dark_pool_access: boolean;
  passcode?: string;
}

export const {
  useAuthorizeOAuthMutation,
  useExchangeOAuthCodeMutation,
  useLogoutMutation,
  useGetPasswordStatusQuery,
  useGetSessionExpiryQuery,
  useExtendSessionMutation,
  useChangePasswordMutation,
  useLoginAsGuestMutation,
  useGetUsersQuery,
  useGetUserLimitsQuery,
  useUpdateUserLimitsMutation,
  useGetDemoPersonasQuery,
  useGetOidcConfigQuery,
  useStartOidcSignInMutation,
  useCompleteOidcSignInMutation,
} = userApi;
