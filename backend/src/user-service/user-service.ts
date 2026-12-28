import "#veta/bootstrap";
import { getCookieToken, hasValidServiceToken } from "#veta/auth";
import { usersPool } from "#veta/db";
import { parseBody, serveFetch } from "#veta/http";
import { logger } from "#veta/logger";
import { createProducer } from "#veta/messaging";
import {
  AlertCreateSchema,
  AuthorizeRequestSchema,
  LimitsUpdateSchema,
  OidcCallbackRequestSchema,
  PreferencesUpdateSchema,
  RegisterRequestSchema,
  SessionValidateSchema,
  SharedWorkspaceCreateSchema,
  TokenRequestSchema,
} from "#veta/schemas/user";
import {
  getTraderArchetype,
  STARTER_MAX_DAILY_NOTIONAL,
  STARTER_MAX_ORDER_QTY,
} from "#veta/trader-archetypes";
import {
  buildLimitsUpdateAuditEvent,
  buildOidcSignInAuditEvent,
  buildRegisterAuditEvent,
  type LimitsSnapshot,
} from "./account-audit.ts";
import { hashPassword, verifyPassword } from "./credentials.ts";
import { type DirectoryEntry, directoryFor } from "./directory.ts";
import { displayNameError } from "./display-name.ts";
import { guestOrigin, provisionGuest } from "./guest.ts";
import {
  buildAuthorizationUrl,
  createJwksClient,
  createPendingStore,
  exchangeCode,
  IdTokenError,
  pkceChallenge,
  randomUrlToken,
  readOidcConfig,
  roleFromGroups,
  userIdFromClaims,
  verifyIdToken,
} from "./oidc.ts";
import {
  makePasswordChangeRoute,
  makePasswordStatusRoute,
  type PasswordSave,
} from "./password-change.ts";
import {
  makeSessionExpiryRoute,
  SESSION_HOURS,
  SESSION_MAX_AGE_SECONDS,
} from "./session-expiry.ts";
import { startSessionPurge } from "./session-purge.ts";

const AUTH_ROLES = [
  "trader",
  "admin",
  "compliance",
  "sales",
  "external-client",
  "viewer",
  "desk-head",
  "risk-manager",
  "oncall",
  "guest",
] as const;
type AuthRole = (typeof AUTH_ROLES)[number];

function parseOAuthClients(config: string): Map<
  string,
  {
    clientId: string;
    redirectUris: string[];
    scopes: string[];
  }
> {
  const result = new Map<
    string,
    {
      clientId: string;
      redirectUris: string[];
      scopes: string[];
    }
  >();

  for (const rawEntry of config.split(";")) {
    const entry = rawEntry.trim();
    if (!entry) continue;

    // Supported formats:
    // 1) clientId:redirect1,redirect2|scope1,scope2
    // 2) clientId|redirect1,redirect2|scope1,scope2
    let clientId = "";
    let redirectPart: string;
    let scopePart = "openid,profile";

    if (entry.includes("|")) {
      const [first = "", second = "postmessage", third = "openid,profile"] = entry.split("|");
      if (first.includes(":")) {
        const sep = first.indexOf(":");
        clientId = first.slice(0, sep).trim();
        redirectPart = first.slice(sep + 1).trim() || second.trim() || "postmessage";
        scopePart = third.trim() || "openid,profile";
      } else {
        clientId = first.trim();
        redirectPart = second.trim() || "postmessage";
        scopePart = third.trim() || "openid,profile";
      }
    } else {
      const sep = entry.indexOf(":");
      clientId = (sep >= 0 ? entry.slice(0, sep) : entry).trim();
      redirectPart = sep >= 0 ? entry.slice(sep + 1).trim() || "postmessage" : "postmessage";
    }

    if (!clientId) continue;
    result.set(clientId, {
      clientId,
      redirectUris: redirectPart
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
      scopes: scopePart
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    });
  }

  return result;
}

function parseUserSecrets(config: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const rawEntry of config.split(";")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const sep = entry.indexOf(":");
    if (sep <= 0) continue;
    const userId = normalizeUserId(entry.slice(0, sep));
    const secret = entry.slice(sep + 1).trim();
    if (!userId || !secret) continue;
    result.set(userId, secret);
  }
  return result;
}

const OAUTH_CLIENTS = new Map<
  string,
  {
    clientId: string;
    redirectUris: string[];
    scopes: string[];
  }
>(
  parseOAuthClients(
    process.env.OAUTH2_CLIENTS ??
      "veta-web:postmessage|openid,profile;veta-automation:postmessage|openid,profile"
  )
);

const OAUTH_USER_SECRETS = parseUserSecrets(process.env.OAUTH2_USER_SECRETS ?? "");
const DEFAULT_DEV_PASSCODE = "veta-dev-passcode";
const OAUTH_SHARED_SECRET = process.env.OAUTH2_SHARED_SECRET ?? DEFAULT_DEV_PASSCODE;
const INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;

if (
  OAUTH_SHARED_SECRET === DEFAULT_DEV_PASSCODE &&
  process.env.VETA_ALLOW_DEFAULT_PASSCODE !== "true"
) {
  logger.error(
    "FATAL: OAUTH2_SHARED_SECRET unset or equals the dev default. " +
      "Set OAUTH2_SHARED_SECRET to a strong random value, or set " +
      "VETA_ALLOW_DEFAULT_PASSCODE=true to acknowledge a dev environment."
  );
  process.exit(1);
}

const oauthCodes = new Map<
  string,
  {
    clientId: string;
    userId: string;
    redirectUri: string;
    scope: string;
    codeChallenge: string;
    codeChallengeMethod: "S256";
    expiresAt: number;
  }
>();

setInterval(() => {
  const now = Date.now();
  for (const [code, entry] of oauthCodes) {
    if (entry.expiresAt <= now) oauthCodes.delete(code);
  }
}, 30_000);

const PORT = Number(process.env.USER_SERVICE_PORT) || 5_008;
const VERSION = process.env.COMMIT_SHA || "dev";

const ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS ?? "http://localhost:5173,http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
);

const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const COOKIE_SECURE = (process.env.COOKIE_SECURE ?? "true").toLowerCase() !== "false";
const COOKIE_SAMESITE = process.env.COOKIE_SAMESITE ?? "Strict";
const COOKIE_BASE = `HttpOnly; SameSite=${COOKIE_SAMESITE}; Path=/${COOKIE_SECURE ? "; Secure" : ""}`;

function applyCors(res: Response, req: Request): Response {
  const origin = req.headers.get("origin");
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return res;
  const headers = new Headers(res.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.append("Vary", "Origin");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const producer = await createProducer("user-service").catch((err) => {
  logger.warn("Redpanda unavailable", { err });
  return null;
});

function randomToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

const OIDC = readOidcConfig(process.env);
const oidcKeys = OIDC ? createJwksClient(OIDC) : null;
const oidcPending = createPendingStore();
const OIDC_STATE_COOKIE = "veta_oidc_state";

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie") ?? "";
  const match = header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
}

function normalizeUserId(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
}

function jsonError(error: string, status = 400, extra?: Record<string, string>): Response {
  return json({ error }, status, extra);
}

function _isAuthRole(role: string): role is AuthRole {
  return AUTH_ROLES.includes(role as AuthRole);
}

function canViewUserDirectory(role: string): boolean {
  return role === "admin" || role === "compliance";
}

function getOAuthClient(clientId: string | undefined, redirectUri: string | undefined) {
  if (!clientId) return null;
  const client = OAUTH_CLIENTS.get(clientId);
  if (!client) return null;
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) return null;
  return client;
}

async function createSessionForUser(
  client: Awaited<ReturnType<typeof usersPool.connect>>,
  userId: string
) {
  const { rows } = await client.queryArray(
    "SELECT id, name, role, avatar_emoji, firm FROM users.users WHERE id = $1",
    [userId]
  );
  if (rows.length === 0) return null;
  const [id, name, role, avatar_emoji, firm] = rows[0];
  const token = randomToken();
  await client.queryArray(
    "INSERT INTO users.sessions (token, user_id, created_at, expires_at) VALUES ($1, $2, now(), now() + interval '8 hours')",
    [token, id]
  );
  producer?.send("user.session", { event: "login", userId: id, ts: Date.now() }).catch(() => {});
  logger.info("session.login", { userId: id, role });
  return {
    token,
    user: {
      id: id as string,
      name: name as string,
      role: role as AuthRole,
      avatar_emoji: avatar_emoji as string,
      firm: (firm as string | null) ?? null,
    },
  };
}

async function derivePkceChallenge(verifier: string): Promise<string> {
  const bytes = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

const MACHINE_ACCOUNT_IDS: ReadonlySet<string> = new Set(["loadgen"]);

const localAdminSignIn = (): boolean =>
  (process.env.LOCAL_ADMIN_SIGN_IN ?? "false").toLowerCase() === "true";

async function verifyOAuthCredentials(
  userId: string,
  providedPassword: string | undefined
): Promise<boolean> {
  const candidate = (providedPassword ?? "").trim();
  if (!candidate) return false;

  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray<[string | null, string | null, string | null]>(
      "SELECT password_hash, auth_source, role FROM users.users WHERE id = $1",
      [userId]
    );
    if (rows[0]?.[1] === "oidc") return false;
    if (rows[0]?.[2] === "admin" && !localAdminSignIn()) return false;
    const stored = rows[0]?.[0];
    if (stored) {
      return await verifyPassword(candidate, stored);
    }
  } finally {
    client.release();
  }

  const userSecret = OAUTH_USER_SECRETS.get(userId);
  if (userSecret) return userSecret === candidate;
  if (MACHINE_ACCOUNT_IDS.has(userId)) return false;

  if (!OAUTH_SHARED_SECRET) return false;
  return OAUTH_SHARED_SECRET === candidate;
}

function json(data: unknown, status = 200, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...(extra ?? {}) },
  });
}

function splitCsv(s: string): string[] {
  return s
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
}

interface QueryClientLike {
  queryArray: (sql: string, params?: unknown[]) => Promise<{ rows?: unknown[][] }>;
}

async function insertAuditEvent(
  client: QueryClientLike,
  event: {
    actorId: string;
    actorRole: string;
    action: string;
    target?: string;
    detail?: Record<string, unknown>;
    ts?: number;
  }
): Promise<void> {
  await client.queryArray(
    `INSERT INTO audit.events (ts, actor_id, actor_role, action, target, detail)
     VALUES (COALESCE(to_timestamp($1::double precision / 1000), now()), $2, $3, $4, $5, $6::jsonb)`,
    [
      event.ts ?? null,
      event.actorId,
      event.actorRole,
      event.action,
      event.target ?? null,
      JSON.stringify(event.detail ?? {}),
    ]
  );
}

async function getUserFromToken(token: string | null) {
  if (!token) return null;
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray(
      `SELECT u.id, u.name, u.role, u.avatar_emoji, u.firm
       FROM users.sessions s JOIN users.users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > now()`,
      [token]
    );
    if (rows.length === 0) return null;
    const [id, name, role, avatar_emoji, firm] = rows[0];
    return { id, name, role, avatar_emoji, firm: firm ?? null } as {
      id: string;
      name: string;
      role: string;
      avatar_emoji: string;
      firm: string | null;
    };
  } finally {
    client.release();
  }
}

const DEFAULT_TRADING_LIMITS = {
  max_order_qty: 10_000,
  max_daily_notional: 1_000_000,
  allowed_strategies: ["LIMIT", "TWAP", "POV", "VWAP"],
  allowed_desks: ["equity"],
  dark_pool_access: false,
  trading_style: "high_touch",
  primary_desk: "equity-cash",
  client_code: null,
  decision_maker_code: null,
  entitlements: "0",
};

async function loadLimits(userId: string) {
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray(
      "SELECT max_order_qty, max_daily_notional, allowed_strategies, allowed_desks, dark_pool_access, trading_style, primary_desk, client_code, decision_maker_code, entitlements::text FROM users.trading_limits WHERE user_id = $1",
      [userId]
    );
    if (rows.length === 0) return DEFAULT_TRADING_LIMITS;
    return {
      max_order_qty: rows[0][0] as number,
      max_daily_notional: rows[0][1] as number,
      allowed_strategies: splitCsv(rows[0][2] as string),
      allowed_desks: splitCsv(rows[0][3] as string),
      dark_pool_access: rows[0][4] as boolean,
      trading_style: rows[0][5] as string,
      primary_desk: rows[0][6] as string,
      client_code: (rows[0][7] as string | null) ?? null,
      decision_maker_code: (rows[0][8] as string | null) ?? null,
      entitlements: rows[0][9] as string,
    };
  } finally {
    client.release();
  }
}

/** GET /directory: the people the caller may chat with (see directory.ts). */
async function handleDirectory(req: Request): Promise<Response> {
  const caller = await getUserFromToken(getCookieToken(req));
  if (!caller) return json({ error: "unauthenticated" }, 401);
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryObject<DirectoryEntry>(
      "SELECT id, name, role, firm FROM users.users ORDER BY name"
    );
    return json({ users: directoryFor(caller, rows) });
  } finally {
    client.release();
  }
}

const withDirectory =
  (next: (req: Request) => Promise<Response>) =>
  (req: Request): Promise<Response> =>
    req.method === "GET" && new URL(req.url).pathname === "/directory"
      ? handleDirectory(req)
      : next(req);

async function sessionCaller(req: Request) {
  const token = getCookieToken(req);
  const user = await getUserFromToken(token);
  return user && token ? { user, token } : null;
}

async function loadPasswordTarget(userId: string) {
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray<[string | null, string]>(
      "SELECT password_hash, auth_source FROM users.users WHERE id = $1",
      [userId]
    );
    return rows.length === 0 ? null : { passwordHash: rows[0][0], authSource: rows[0][1] };
  } finally {
    client.release();
  }
}

async function changeablePasswordIds(): Promise<string[]> {
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray<[string]>(
      "SELECT id FROM users.users WHERE password_hash IS NOT NULL AND auth_source = 'local' ORDER BY id"
    );
    return rows.map(([id]) => id);
  } finally {
    client.release();
  }
}

// Sets the new hash, ends the user's other sessions and records the audit event.
async function savePassword(change: PasswordSave): Promise<void> {
  const client = await usersPool.connect();
  try {
    await client.queryArray("BEGIN");
    await client.queryArray("UPDATE users.users SET password_hash = $1 WHERE id = $2", [
      change.passwordHash,
      change.userId,
    ]);
    await client.queryArray(
      "DELETE FROM users.sessions WHERE user_id = $1 AND ($2::text IS NULL OR token <> $2)",
      [change.userId, change.keepToken]
    );
    await insertAuditEvent(client, change.audit);
    await client.queryArray("COMMIT");
  } catch (err) {
    await client.queryArray("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const passwordRoutes = [
  makePasswordChangeRoute({
    caller: sessionCaller,
    loadTarget: loadPasswordTarget,
    verify: verifyPassword,
    hash: hashPassword,
    save: savePassword,
    publishRevoked: (userId) => {
      producer?.send("user.session", { event: "revoked", userId, ts: Date.now() }).catch(() => {});
    },
    now: Date.now,
  }),
  makePasswordStatusRoute({ caller: sessionCaller, changeableIds: changeablePasswordIds }),
];

const withPasswordRoutes =
  (next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> => {
    const pending = passwordRoutes.map((route) => route(req)).find((r) => r !== null);
    if (!pending) return next(req);
    const reply = await pending;
    return json(reply.body, reply.status);
  };

async function readSessionExpiry(token: string): Promise<Date | null> {
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray<[Date]>(
      "SELECT expires_at FROM users.sessions WHERE token = $1 AND expires_at > now()",
      [token]
    );
    return rows[0]?.[0] ?? null;
  } finally {
    client.release();
  }
}

async function extendSession(token: string): Promise<Date | null> {
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray<[Date]>(
      `UPDATE users.sessions SET expires_at = now() + interval '${SESSION_HOURS} hours'
       WHERE token = $1 AND expires_at > now() RETURNING expires_at`,
      [token]
    );
    return rows[0]?.[0] ?? null;
  } finally {
    client.release();
  }
}

const sessionExpiryRoute = makeSessionExpiryRoute({
  token: getCookieToken,
  readExpiry: readSessionExpiry,
  extend: extendSession,
  cookie: (token) => `veta_user=${token}; ${COOKIE_BASE}; Max-Age=${SESSION_MAX_AGE_SECONDS}`,
});

const withSessionExpiry =
  (next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> => {
    const pending = sessionExpiryRoute(req);
    if (!pending) return next(req);
    const reply = await pending;
    return json(reply.body, reply.status, reply.headers);
  };

// Logs every log off with its outcome, so a failed one shows up in `docker logs`.
const isLogout = (req: Request): boolean =>
  req.method === "DELETE" && new URL(req.url).pathname === "/sessions";

async function sessionOwner(token: string | null): Promise<string | null> {
  if (!token) return null;
  const client = await usersPool.connect();
  try {
    const { rows } = await client.queryArray(
      "SELECT user_id FROM users.sessions WHERE token = $1",
      [token]
    );
    return (rows[0]?.[0] as string | undefined) ?? null;
  } finally {
    client.release();
  }
}

const withLogoutLog =
  (next: (req: Request) => Promise<Response>) =>
  async (req: Request): Promise<Response> => {
    if (!isLogout(req)) return next(req);
    const userId = await sessionOwner(getCookieToken(req));
    const res = await next(req);
    logger.info("session.logout", { userId, hadSession: userId !== null, status: res.status });
    return res;
  };

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return json({ service: "user-service", version: VERSION, status: "ok" });
  }

  if (req.method === "GET" && path === "/users") {
    const caller = await getUserFromToken(getCookieToken(req));
    if (!caller) return json({ error: "unauthenticated" }, 401);
    if (!canViewUserDirectory(caller.role)) {
      return json({ error: "forbidden, admin or compliance only" }, 403);
    }
    const client = await usersPool.connect();
    try {
      const { rows } = await client.queryArray(
        "SELECT id, name, role, avatar_emoji, firm FROM users.users ORDER BY role DESC, name"
      );
      return json(
        rows.map(([id, name, role, avatar_emoji, firm]) => ({
          id,
          name,
          role,
          avatar_emoji,
          firm: firm ?? null,
        }))
      );
    } finally {
      client.release();
    }
  }

  if (req.method === "GET" && path === "/personas") {
    const demoMode = (process.env.VETA_DEMO_MODE ?? "false").toLowerCase() === "true";
    if (!demoMode) return json({ error: "demo mode disabled" }, 404);
    const personaRoles = [
      "trader",
      "desk-head",
      "risk-manager",
      "compliance",
      "sales",
      "oncall",
      "external-client",
      "viewer",
      ...(localAdminSignIn() ? ["admin"] : []),
    ];
    const client = await usersPool.connect();
    try {
      const { rows } = await client.queryArray(
        `SELECT u.id, u.name, u.role, u.avatar_emoji, u.description,
                l.trading_style, l.primary_desk, l.allowed_strategies, l.max_order_qty, l.dark_pool_access
         FROM users.users u
         LEFT JOIN users.trading_limits l ON l.user_id = u.id
         WHERE u.role = ANY($1::text[])
           AND u.auth_source = 'local'
           AND u.id NOT IN ('loadgen', 'test-full-trader')
           AND (u.id NOT LIKE 'synthetic-trader-%'
                OR (u.id LIKE 'synthetic-trader-%-viewer' AND u.role = 'viewer'))
         ORDER BY
           CASE u.role
             WHEN 'trader' THEN 1
             WHEN 'desk-head' THEN 2
             WHEN 'risk-manager' THEN 3
             WHEN 'sales' THEN 4
             WHEN 'external-client' THEN 5
             WHEN 'compliance' THEN 6
             WHEN 'oncall' THEN 7
             WHEN 'admin' THEN 8
             WHEN 'viewer' THEN 9
             ELSE 10
           END,
           l.primary_desk NULLS LAST,
           l.trading_style NULLS LAST,
           u.name`,
        [personaRoles]
      );
      return json({
        personas: rows.map((r) => {
          const id = r[0] as string;
          return {
            id,
            name: r[1] as string,
            role: r[2] as string,
            avatar_emoji: r[3] as string,
            description: (r[4] as string) ?? "",
            trading_style: (r[5] as string) ?? null,
            primary_desk: (r[6] as string) ?? null,
            allowed_strategies: r[7] ? splitCsv(r[7] as string) : [],
            max_order_qty: (r[8] as number) ?? 0,
            dark_pool_access: (r[9] as boolean) ?? false,
            passcode: OAUTH_USER_SECRETS.get(id) ?? OAUTH_SHARED_SECRET,
          };
        }),
      });
    } finally {
      client.release();
    }
  }

  if (req.method === "POST" && path === "/sessions") {
    return jsonError(
      "legacy /sessions login is disabled; use OAuth2 /oauth/authorize + /oauth/token",
      410
    );
  }

  if (req.method === "DELETE" && path === "/sessions") {
    const token = getCookieToken(req);
    if (token) {
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          "SELECT user_id FROM users.sessions WHERE token = $1",
          [token]
        );
        await client.queryArray("DELETE FROM users.sessions WHERE token = $1", [token]);
        // Published after the delete so a consumer cannot revalidate the old token.
        if (rows.length > 0) {
          producer
            ?.send("user.session", { event: "logout", userId: rows[0][0], ts: Date.now() })
            .catch(() => {});
        }
      } finally {
        client.release();
      }
    }
    return json({ success: true }, 200, {
      "Set-Cookie": `veta_user=; ${COOKIE_BASE}; Max-Age=0`,
    });
  }

  if (req.method === "GET" && path === "/sessions/me") {
    const user = await getUserFromToken(getCookieToken(req));
    if (!user) return json({ error: "unauthenticated" }, 401);
    const limits = await loadLimits(user.id);
    return json({ ...user, limits });
  }

  if (req.method === "POST" && path === "/sessions/validate") {
    const parsed = await parseBody(req, SessionValidateSchema);
    if (!parsed.ok) return parsed.res;
    const user = await getUserFromToken(parsed.data.token ?? null);
    if (!user) return json({ error: "unauthenticated" }, 401);
    const limits = await loadLimits(user.id);
    return json({ user, limits });
  }

  const limitsMatch = path.match(/^\/users\/([^/]+)\/limits$/);
  if (limitsMatch) {
    const userId = limitsMatch[1];
    if (req.method === "GET") {
      if (!hasValidServiceToken(req, INTERNAL_SERVICE_TOKEN)) {
        const caller = await getUserFromToken(getCookieToken(req));
        if (!caller) return json({ error: "unauthenticated" }, 401);
        const canReadAny =
          caller.role === "admin" || caller.role === "compliance" || caller.role === "risk-manager";
        if (!canReadAny && caller.id !== userId) {
          return json({ error: "forbidden" }, 403);
        }
      }
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          "SELECT max_order_qty, max_daily_notional, allowed_strategies, allowed_desks, dark_pool_access, trading_style, primary_desk, client_code, decision_maker_code, entitlements::text FROM users.trading_limits WHERE user_id = $1",
          [userId]
        );
        if (rows.length === 0) return json({ error: "user not found" }, 404);
        const [
          max_order_qty,
          max_daily_notional,
          allowed_strategies,
          allowed_desks,
          dark_pool_access,
          trading_style,
          primary_desk,
          client_code,
          decision_maker_code,
          entitlements,
        ] = rows[0];
        return json({
          userId,
          max_order_qty,
          max_daily_notional,
          allowed_strategies: splitCsv(allowed_strategies as string),
          allowed_desks: splitCsv(allowed_desks as string),
          dark_pool_access: dark_pool_access as boolean,
          trading_style: trading_style as string,
          primary_desk: primary_desk as string,
          client_code: (client_code as string | null) ?? null,
          decision_maker_code: (decision_maker_code as string | null) ?? null,
          entitlements: entitlements as string,
        });
      } finally {
        client.release();
      }
    }
    if (req.method === "PUT") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      if (caller.role !== "admin") return json({ error: "forbidden, admin only" }, 403);
      const parsed = await parseBody(req, LimitsUpdateSchema);
      if (!parsed.ok) return parsed.res;
      const body = parsed.data;

      const client = await usersPool.connect();
      try {
        await client.queryArray("BEGIN");
        const { rows } = await client.queryArray(
          "SELECT max_order_qty, max_daily_notional, allowed_strategies, allowed_desks, dark_pool_access FROM users.trading_limits WHERE user_id = $1",
          [userId]
        );
        if (rows.length === 0) {
          await client.queryArray("ROLLBACK").catch(() => {});
          return json({ error: "user not found" }, 404);
        }
        const [cur_qty, cur_notional, cur_strategies, cur_desks, cur_dark_pool] = rows[0];
        const before: LimitsSnapshot = {
          max_order_qty: cur_qty as number,
          max_daily_notional: cur_notional as number,
          allowed_strategies: splitCsv(cur_strategies as string),
          allowed_desks: splitCsv(cur_desks as string),
          dark_pool_access: cur_dark_pool as boolean,
        };
        const after: LimitsSnapshot = {
          max_order_qty: body.max_order_qty ?? before.max_order_qty,
          max_daily_notional: body.max_daily_notional ?? before.max_daily_notional,
          allowed_strategies: body.allowed_strategies ?? before.allowed_strategies,
          allowed_desks: body.allowed_desks ?? before.allowed_desks,
          dark_pool_access: body.dark_pool_access ?? before.dark_pool_access,
        };
        await client.queryArray(
          "UPDATE users.trading_limits SET max_order_qty=$1, max_daily_notional=$2, allowed_strategies=$3, allowed_desks=$4, dark_pool_access=$5 WHERE user_id=$6",
          [
            after.max_order_qty,
            after.max_daily_notional,
            after.allowed_strategies.join(","),
            after.allowed_desks.join(","),
            after.dark_pool_access,
            userId,
          ]
        );
        await insertAuditEvent(
          client,
          buildLimitsUpdateAuditEvent(caller, userId, before, after, Date.now())
        );
        await client.queryArray("COMMIT");
        return json({ success: true });
      } catch (err) {
        await client.queryArray("ROLLBACK").catch(() => {});
        logger.error("limits update failed", { userId, callerId: caller.id, err });
        return json({ error: "internal error" }, 500);
      } finally {
        client.release();
      }
    }
  }

  const prefsMatch = path.match(/^\/users\/([^/]+)\/preferences$/);
  if (prefsMatch) {
    const userId = prefsMatch[1];
    if (req.method === "GET") {
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          "SELECT data FROM users.user_preferences WHERE user_id = $1",
          [userId]
        );
        if (rows.length === 0) return json({ error: "user not found" }, 404);
        return json(rows[0][0] ?? {});
      } finally {
        client.release();
      }
    }
    if (req.method === "PUT") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      if (caller.id !== userId && caller.role !== "admin") return json({ error: "forbidden" }, 403);
      const parsed = await parseBody(req, PreferencesUpdateSchema);
      if (!parsed.ok) return parsed.res;
      const client = await usersPool.connect();
      try {
        await client.queryArray(
          "INSERT INTO users.user_preferences (user_id, data) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data",
          [userId, parsed.data]
        );
        logger.info("preferences.updated", { userId, ts: Date.now() });
        producer
          ?.send("user.preferences", { event: "updated", userId, ts: Date.now() })
          ?.catch(() => {});
        return json({ success: true });
      } finally {
        client.release();
      }
    }
  }

  if (req.method === "GET" && path === "/shared-workspaces") {
    const caller = await getUserFromToken(getCookieToken(req));
    if (!caller) return json({ error: "unauthenticated" }, 401);
    const client = await usersPool.connect();
    try {
      const { rows } = await client.queryArray(
        `SELECT sw.id, sw.owner_id, u.name, u.avatar_emoji, sw.name, sw.description, sw.created_at
         FROM users.shared_workspaces sw JOIN users.users u ON u.id = sw.owner_id
         WHERE sw.owner_id != $1 ORDER BY sw.created_at DESC`,
        [caller.id]
      );
      return json(
        rows.map(([id, ownerId, ownerName, ownerEmoji, name, description, createdAt]) => ({
          id,
          ownerId,
          ownerName,
          ownerEmoji,
          name,
          description,
          createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
        }))
      );
    } finally {
      client.release();
    }
  }

  if (req.method === "POST" && path === "/shared-workspaces") {
    const caller = await getUserFromToken(getCookieToken(req));
    if (!caller) return json({ error: "unauthenticated" }, 401);
    const parsed = await parseBody(req, SharedWorkspaceCreateSchema);
    if (!parsed.ok) return parsed.res;
    const body = parsed.data;
    const id = crypto.randomUUID();
    const client = await usersPool.connect();
    try {
      await client.queryArray(
        "INSERT INTO users.shared_workspaces (id, owner_id, name, description, model_json) VALUES ($1,$2,$3,$4,$5)",
        [id, caller.id, body.name, body.description ?? "", body.model]
      );
      return json({ id });
    } finally {
      client.release();
    }
  }

  const sharedMatch = path.match(/^\/shared-workspaces\/([^/]+)$/);
  if (sharedMatch) {
    const sharedId = sharedMatch[1];

    if (req.method === "GET") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          `SELECT sw.id, sw.owner_id, u.name, u.avatar_emoji, sw.name, sw.description, sw.model_json, sw.created_at
           FROM users.shared_workspaces sw JOIN users.users u ON u.id = sw.owner_id WHERE sw.id = $1`,
          [sharedId]
        );
        if (rows.length === 0) return json({ error: "not found" }, 404);
        const [id, ownerId, ownerName, ownerEmoji, name, description, model, createdAt] = rows[0];
        return json({
          id,
          ownerId,
          ownerName,
          ownerEmoji,
          name,
          description,
          model,
          createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt,
        });
      } finally {
        client.release();
      }
    }

    if (req.method === "DELETE") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          "SELECT owner_id FROM users.shared_workspaces WHERE id = $1",
          [sharedId]
        );
        if (rows.length === 0) return json({ error: "not found" }, 404);
        if (rows[0][0] !== caller.id && caller.role !== "admin")
          return json({ error: "forbidden" }, 403);
        await client.queryArray("DELETE FROM users.shared_workspaces WHERE id = $1", [sharedId]);
        return json({ success: true });
      } finally {
        client.release();
      }
    }
  }

  const alertsMatch = path.match(/^\/users\/([^/]+)\/alerts$/);
  if (alertsMatch) {
    const userId = alertsMatch[1];
    if (req.method === "GET") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      if (caller.id !== userId && caller.role !== "admin") return json({ error: "forbidden" }, 403);
      const client = await usersPool.connect();
      try {
        const { rows } = await client.queryArray(
          "SELECT id, severity, source, message, detail, ts, dismissed, dismissed_at FROM users.user_alerts WHERE user_id=$1 ORDER BY ts DESC LIMIT 200",
          [userId]
        );
        return json(
          rows.map(([id, severity, source, message, detail, ts, dismissed, dismissedAt]) => ({
            id,
            severity,
            source,
            message,
            detail: detail ?? undefined,
            ts: ts instanceof Date ? ts.getTime() : ts,
            dismissed: dismissed === true,
            dismissedAt:
              dismissedAt instanceof Date ? dismissedAt.getTime() : (dismissedAt ?? undefined),
          }))
        );
      } finally {
        client.release();
      }
    }
    if (req.method === "POST") {
      const caller = await getUserFromToken(getCookieToken(req));
      if (!caller) return json({ error: "unauthenticated" }, 401);
      if (caller.id !== userId && caller.role !== "admin") return json({ error: "forbidden" }, 403);
      const parsed = await parseBody(req, AlertCreateSchema);
      if (!parsed.ok) return parsed.res;
      const body = parsed.data;
      const id = body.id ?? crypto.randomUUID();
      const client = await usersPool.connect();
      try {
        await client.queryArray(
          "INSERT INTO users.user_alerts (id, user_id, severity, source, message, detail, ts) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING",
          [
            id,
            userId,
            body.severity,
            body.source,
            body.message,
            body.detail ?? null,
            new Date(body.ts ?? Date.now()),
          ]
        );
        return json({ id });
      } finally {
        client.release();
      }
    }
  }

  const alertsDismissAllMatch = path.match(/^\/users\/([^/]+)\/alerts\/dismiss-all$/);
  if (req.method === "PUT" && alertsDismissAllMatch) {
    const userId = alertsDismissAllMatch[1];
    const caller = await getUserFromToken(getCookieToken(req));
    if (!caller) return json({ error: "unauthenticated" }, 401);
    if (caller.id !== userId && caller.role !== "admin") return json({ error: "forbidden" }, 403);
    const client = await usersPool.connect();
    try {
      await client.queryArray(
        "UPDATE users.user_alerts SET dismissed=true, dismissed_at=now() WHERE user_id=$1 AND dismissed=false",
        [userId]
      );
      return json({ success: true });
    } finally {
      client.release();
    }
  }

  const alertDismissMatch = path.match(/^\/users\/([^/]+)\/alerts\/([^/]+)\/dismiss$/);
  if (req.method === "PUT" && alertDismissMatch) {
    const userId = alertDismissMatch[1];
    const alertId = alertDismissMatch[2];
    const caller = await getUserFromToken(getCookieToken(req));
    if (!caller) return json({ error: "unauthenticated" }, 401);
    if (caller.id !== userId && caller.role !== "admin") return json({ error: "forbidden" }, 403);
    const client = await usersPool.connect();
    try {
      await client.queryArray(
        "UPDATE users.user_alerts SET dismissed=true, dismissed_at=now() WHERE id=$1 AND user_id=$2",
        [alertId, userId]
      );
      return json({ success: true });
    } finally {
      client.release();
    }
  }

  // ---------------------------------------------------------------------------
  // OAuth2 / OIDC-lite provider
  // ---------------------------------------------------------------------------

  if (req.method === "GET" && path === "/.well-known/openid-configuration") {
    const issuer = `${url.protocol}//${url.host}`;
    return json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["openid", "profile"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  }

  if (req.method === "GET" && path === "/oauth/clients") {
    return json({
      clients: [...OAUTH_CLIENTS.values()].map((client) => ({
        client_id: client.clientId,
        redirect_uris: client.redirectUris,
        scopes: client.scopes,
      })),
    });
  }

  if (req.method === "POST" && (path === "/oauth/authorize" || path === "/auth/authorize")) {
    const parsed = await parseBody(req, AuthorizeRequestSchema);
    if (!parsed.ok) return parsed.res;
    const body = parsed.data;

    const redirectUri = body.redirect_uri ?? "postmessage";
    const oauthClient = getOAuthClient(body.client_id, redirectUri);
    if (!oauthClient) return jsonError("invalid_client", 401);

    const requestedUserId = normalizeUserId(body.username ?? body.userId ?? "");
    if (!requestedUserId) return jsonError("username required", 400);
    if (!(await verifyOAuthCredentials(requestedUserId, body.password))) {
      return jsonError("invalid_credentials", 401);
    }

    const client = await usersPool.connect();
    try {
      const { rows } = await client.queryArray("SELECT id FROM users.users WHERE id = $1", [
        requestedUserId,
      ]);
      if (rows.length === 0) return jsonError("user not found", 404);

      const code = crypto.randomUUID();
      const scope = body.scope?.trim() || oauthClient.scopes.join(" ");
      oauthCodes.set(code, {
        clientId: oauthClient.clientId,
        userId: requestedUserId,
        redirectUri,
        scope,
        codeChallenge: body.code_challenge,
        codeChallengeMethod: "S256",
        expiresAt: Date.now() + 60_000,
      });

      return json({ code, redirect_uri: redirectUri, expires_in: 60, scope, token_type: "none" });
    } finally {
      client.release();
    }
  }

  // Guest mode: any client can POST /oauth/guest (no auth, no PKCE) and
  // get a short-lived session for an ephemeral `guest-<hex>` user with
  // role=guest. Off by default. The gateway rate-limits order submissions
  // from guests (see PUBLIC_GUEST_TRADING in gateway.ts).
  if (req.method === "POST" && path === "/oauth/guest") {
    if (process.env.PUBLIC_GUEST_TRADING !== "true") {
      return jsonError("guest mode disabled", 403);
    }
    const guestId = `guest-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const client = await usersPool.connect();
    try {
      const session = await provisionGuest(client, guestId, createSessionForUser);
      if (!session) return jsonError("guest provisioning failed", 500);
      logger.info("guest.created", guestOrigin(guestId, req.headers));
      return json(
        {
          access_token: session.token,
          token_type: "bearer",
          expires_in: 28_800,
          scope: "openid profile",
          user: session.user,
        },
        200,
        { "Set-Cookie": `veta_user=${session.token}; ${COOKIE_BASE}; Max-Age=28800` }
      );
    } finally {
      client.release();
    }
  }

  if (req.method === "GET" && path === "/oauth/oidc/config") {
    return json({ enabled: OIDC !== null });
  }

  if (req.method === "POST" && path === "/oauth/oidc/start") {
    if (!OIDC) return jsonError("single sign-on is not enabled", 404);
    const state = randomUrlToken();
    const nonce = randomUrlToken();
    const codeVerifier = randomUrlToken(48);
    if (!oidcPending.add(state, { nonce, codeVerifier }, Date.now())) {
      return jsonError("too many sign-ins in progress", 503);
    }
    const authorizationUrl = buildAuthorizationUrl(OIDC, {
      state,
      nonce,
      codeChallenge: await pkceChallenge(codeVerifier),
    });
    return json({ authorization_url: authorizationUrl }, 200, {
      "Set-Cookie": `${OIDC_STATE_COOKIE}=${state}; ${COOKIE_BASE}; Max-Age=600`,
    });
  }

  if (req.method === "POST" && path === "/oauth/oidc/callback") {
    if (!OIDC || !oidcKeys) return jsonError("single sign-on is not enabled", 404);
    const parsed = await parseBody(req, OidcCallbackRequestSchema);
    if (!parsed.ok) return parsed.res;
    const { code, state } = parsed.data;

    const pending = oidcPending.take(state, Date.now());
    if (!pending || readCookie(req, OIDC_STATE_COOKIE) !== state) {
      return jsonError("invalid_state", 400);
    }

    let claims: Awaited<ReturnType<typeof verifyIdToken>>;
    try {
      const idToken = await exchangeCode(OIDC, code, pending.codeVerifier);
      claims = await verifyIdToken(idToken, {
        config: OIDC,
        keys: await oidcKeys(),
        expectedNonce: pending.nonce,
        nowSeconds: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      if (err instanceof IdTokenError) {
        logger.warn("oidc sign-in rejected", { reason: err.message });
        return jsonError("invalid_id_token", 401);
      }
      logger.error("oidc sign-in failed", { err });
      return jsonError("identity provider unavailable", 502);
    }

    const userId = userIdFromClaims(claims);
    if (!userId) return jsonError("unsupported user name", 400);
    const role = roleFromGroups(claims.groups);
    const displayName = (claims.name ?? userId).trim().slice(0, 120) || userId;

    const client = await usersPool.connect();
    try {
      await client.queryArray("BEGIN");
      const { rows } = await client.queryArray<[string, string]>(
        "SELECT role, auth_source FROM users.users WHERE id = $1 FOR UPDATE",
        [userId]
      );
      const existing = rows[0];
      if (existing && existing[1] !== "oidc") {
        await client.queryArray("ROLLBACK").catch(() => {});
        logger.warn("oidc sign-in collides with a local account", { userId });
        return jsonError("a local account already uses this name", 409);
      }
      if (!existing) {
        await client.queryArray(
          "INSERT INTO users.users (id, name, role, avatar_emoji, description, auth_source) VALUES ($1, $2, $3, '🔐', 'Single sign-on account', 'oidc')",
          [userId, displayName, role]
        );
        await client.queryArray(
          "INSERT INTO users.trading_limits (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
          [userId]
        );
      } else {
        await client.queryArray("UPDATE users.users SET role = $2, name = $3 WHERE id = $1", [
          userId,
          role,
          displayName,
        ]);
        if (existing[0] !== role) {
          await client.queryArray("DELETE FROM users.sessions WHERE user_id = $1", [userId]);
        }
      }
      const outcome = !existing
        ? "provisioned"
        : existing[0] === role
          ? "signed_in"
          : "role_changed";
      await insertAuditEvent(client, buildOidcSignInAuditEvent(userId, role, outcome, Date.now()));
      const session = await createSessionForUser(client, userId);
      if (!session) {
        await client.queryArray("ROLLBACK").catch(() => {});
        return jsonError("user not found", 404);
      }
      await client.queryArray("COMMIT");
      if (outcome === "role_changed") {
        producer
          ?.send("user.session", { event: "revoked", userId, ts: Date.now() })
          .catch(() => {});
      }
      return json(
        {
          access_token: session.token,
          token_type: "bearer",
          expires_in: 28_800,
          scope: "openid profile",
          user: session.user,
        },
        200,
        { "Set-Cookie": `veta_user=${session.token}; ${COOKIE_BASE}; Max-Age=28800` }
      );
    } catch (err) {
      await client.queryArray("ROLLBACK").catch(() => {});
      logger.error("oidc sign-in could not be recorded", { userId, err });
      return jsonError("internal error", 500);
    } finally {
      client.release();
    }
  }

  if (req.method === "POST" && (path === "/oauth/token" || path === "/auth/token")) {
    const parsed = await parseBody(req, TokenRequestSchema);
    if (!parsed.ok) return parsed.res;
    const body = parsed.data;

    const entry = oauthCodes.get(body.code);
    if (!entry || entry.expiresAt < Date.now()) {
      oauthCodes.delete(body.code);
      return jsonError("invalid_grant", 400);
    }

    const oauthClient = getOAuthClient(body.client_id, body.redirect_uri ?? entry.redirectUri);
    if (
      !oauthClient ||
      oauthClient.clientId !== entry.clientId ||
      (body.redirect_uri ?? entry.redirectUri) !== entry.redirectUri
    ) {
      return jsonError("invalid_client", 401);
    }

    const derivedChallenge = await derivePkceChallenge(body.code_verifier);
    if (derivedChallenge !== entry.codeChallenge) return jsonError("invalid_grant", 400);
    oauthCodes.delete(body.code);

    const client = await usersPool.connect();
    try {
      const session = await createSessionForUser(client, entry.userId);
      if (!session) return jsonError("user not found", 404);

      return json(
        {
          access_token: session.token,
          token_type: "bearer",
          expires_in: 28_800,
          scope: entry.scope,
          user: session.user,
        },
        200,
        { "Set-Cookie": `veta_user=${session.token}; ${COOKIE_BASE}; Max-Age=28800` }
      );
    } finally {
      client.release();
    }
  }

  if (req.method === "POST" && (path === "/oauth/register" || path === "/auth/register")) {
    if (process.env.OAUTH_ALLOW_PUBLIC_REGISTER !== "true") {
      return jsonError("registration disabled", 403);
    }
    const parsed = await parseBody(req, RegisterRequestSchema);
    if (!parsed.ok) return parsed.res;
    const body = parsed.data;

    const userId = normalizeUserId(body.username ?? body.userId ?? "");
    if (userId.length < 2) return jsonError("username too short", 400);
    if (!body.password || body.password.length < 8) {
      return jsonError("password must be at least 8 characters", 400);
    }
    const nameError = displayNameError(body.name, userId);
    if (nameError) return jsonError(nameError, 400);
    const archetype = getTraderArchetype(body.archetype);
    if (!archetype) return jsonError("unknown trader archetype", 400);

    const passwordHash = await hashPassword(body.password);

    const client = await usersPool.connect();
    try {
      await client.queryArray("BEGIN");
      const { rows: existing } = await client.queryArray(
        "SELECT id FROM users.users WHERE id = $1",
        [userId]
      );
      if (existing.length > 0) {
        await client.queryArray("ROLLBACK").catch(() => {});
        return jsonError("username already exists", 409);
      }

      await client.queryArray(
        "INSERT INTO users.users (id, name, role, avatar_emoji, password_hash, description) VALUES ($1, $2, 'trader', '🧑‍💻', $3, $4)",
        [userId, body.name.trim(), passwordHash, archetype.label]
      );
      await client.queryArray(
        `INSERT INTO users.trading_limits
          (user_id, max_order_qty, max_daily_notional, allowed_strategies, allowed_desks, dark_pool_access, trading_style, primary_desk)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          userId,
          STARTER_MAX_ORDER_QTY,
          STARTER_MAX_DAILY_NOTIONAL,
          archetype.allowedStrategies,
          archetype.allowedDesks,
          archetype.darkPoolAccess,
          archetype.tradingStyle,
          archetype.primaryDesk,
        ]
      );
      await insertAuditEvent(client, buildRegisterAuditEvent(userId, archetype.id, Date.now()));
      await client.queryArray("COMMIT");
      producer
        ?.send("user.session", {
          event: "register",
          userId,
          archetype: archetype.id,
          ts: Date.now(),
        })
        .catch(() => {});
      return json({ userId, name: body.name.trim(), role: "trader", archetype: archetype.id }, 201);
    } catch (err) {
      await client.queryArray("ROLLBACK").catch(() => {});
      logger.error("registration failed", { userId, err });
      return jsonError("internal error", 500);
    } finally {
      client.release();
    }
  }

  // ---------------------------------------------------------------------------

  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
}

logger.info(`running on port ${PORT}`);
startSessionPurge({ connect: () => usersPool.connect() });
serveFetch({ port: PORT }, async (req) =>
  applyCors(
    await withDirectory(withPasswordRoutes(withSessionExpiry(withLogoutLog(handle))))(req),
    req
  )
);
