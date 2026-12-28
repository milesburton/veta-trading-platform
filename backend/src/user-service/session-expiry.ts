// GET /sessions/expiry and POST /sessions/extend. Sessions last 8 hours; the
// web app warns before the end and lets the user extend (WCAG 2.2.1).
// See /platform/security/#session-length.

/** How long a new or extended session lasts. */
export const SESSION_HOURS = 8;
export const SESSION_MAX_AGE_SECONDS = SESSION_HOURS * 60 * 60;

export interface SessionExpiryDeps {
  token: (req: Request) => string | null;
  /** When the live session ends, or null when the token has no live session. */
  readExpiry: (token: string) => Promise<Date | null>;
  /** Push a live session's end SESSION_HOURS from now; null when it has already ended. */
  extend: (token: string) => Promise<Date | null>;
  /** The Set-Cookie value that re-issues the session cookie for SESSION_MAX_AGE_SECONDS. */
  cookie: (token: string) => string;
}

export interface ExpiryReply {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

const unauthenticated: ExpiryReply = { status: 401, body: { error: "unauthenticated" } };

const expiryBody = (expiresAt: Date) => ({ expiresAt: expiresAt.toISOString() });

async function readRoute(deps: SessionExpiryDeps, token: string): Promise<ExpiryReply> {
  const expiresAt = await deps.readExpiry(token);
  return expiresAt ? { status: 200, body: expiryBody(expiresAt) } : unauthenticated;
}

async function extendRoute(deps: SessionExpiryDeps, token: string): Promise<ExpiryReply> {
  const expiresAt = await deps.extend(token);
  if (!expiresAt) return unauthenticated;
  return {
    status: 200,
    body: expiryBody(expiresAt),
    headers: { "Set-Cookie": deps.cookie(token) },
  };
}

const ROUTES: Record<string, (deps: SessionExpiryDeps, token: string) => Promise<ExpiryReply>> = {
  "GET /sessions/expiry": readRoute,
  "POST /sessions/extend": extendRoute,
};

/** The reply for a session expiry request, or null when the request is for another route. */
export function makeSessionExpiryRoute(deps: SessionExpiryDeps) {
  return (req: Request): Promise<ExpiryReply> | null => {
    const route = ROUTES[`${req.method} ${new URL(req.url).pathname}`];
    if (!route) return null;
    const token = deps.token(req);
    return token ? route(deps, token) : Promise.resolve(unauthenticated);
  };
}
