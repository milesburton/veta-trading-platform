import type { AuditEvent } from "../lib/audit.ts";

// PUT /users/{id}/password. See /platform/security/#changing-a-password.

const MIN_PASSWORD_LENGTH = 8;
const PASSWORD_PATH = /^\/users\/([^/]+)\/password$/;

export interface Caller {
  id: string;
  role: string;
}

export interface PasswordTarget {
  passwordHash: string | null;
  authSource: string;
}

interface PasswordChangeBody {
  currentPassword?: string;
  newPassword: string;
}

export interface PasswordSave {
  userId: string;
  passwordHash: string;
  keepToken: string | null;
  audit: AuditEvent;
}

export interface PasswordChangeDeps {
  caller: (req: Request) => Promise<{ user: Caller; token: string } | null>;
  loadTarget: (userId: string) => Promise<PasswordTarget | null>;
  verify: (password: string, hash: string) => Promise<boolean>;
  hash: (password: string) => Promise<string>;
  save: (change: PasswordSave) => Promise<void>;
  publishRevoked: (userId: string) => void;
  now: () => number;
}

type Reply = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): Reply => ({ status, body: { error } });

/** Only accounts with a locally stored password: people-created traders, not demo or SSO users. */
export function hasChangeablePassword(target: PasswordTarget | null): boolean {
  return [target?.passwordHash, target?.authSource === "local"].every(Boolean);
}

function authorise(caller: Caller, userId: string): Reply | null {
  if (caller.id === userId || caller.role === "admin") return null;
  return fail(403, "you can only change your own password");
}

const isLongEnough = (pw: unknown): pw is string =>
  typeof pw === "string" && pw.length >= MIN_PASSWORD_LENGTH;

function validateBody(body: unknown): PasswordChangeBody | Reply {
  const b = (body ?? {}) as Partial<PasswordChangeBody>;
  if (!isLongEnough(b.newPassword)) {
    return fail(400, `new password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const current = typeof b.currentPassword === "string" ? b.currentPassword : undefined;
  return { currentPassword: current, newPassword: b.newPassword };
}

async function checkCurrent(
  deps: PasswordChangeDeps,
  isSelf: boolean,
  body: PasswordChangeBody,
  storedHash: string
): Promise<Reply | null> {
  if (!isSelf) return null;
  const ok = await deps.verify(body.currentPassword ?? "", storedHash);
  return ok ? null : fail(403, "current password is incorrect");
}

export function buildPasswordAuditEvent(caller: Caller, userId: string, ts: number): AuditEvent {
  const self = caller.id === userId;
  return {
    actorId: caller.id,
    actorRole: caller.role,
    action: self ? "account_password_change" : "account_password_reset",
    target: userId,
    detail: {},
    ts,
  };
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

interface PasswordRequest {
  user: Caller;
  token: string;
  body: PasswordChangeBody;
}

const isReply = (x: object): x is Reply => "status" in x;

async function identify(
  deps: PasswordChangeDeps,
  req: Request,
  userId: string
): Promise<PasswordRequest | Reply> {
  const session = await deps.caller(req);
  if (!session) return fail(401, "unauthenticated");
  const denied = authorise(session.user, userId);
  if (denied) return denied;
  const body = validateBody(await readJson(req));
  return isReply(body) ? body : { ...session, body };
}

async function loadChangeable(
  deps: PasswordChangeDeps,
  userId: string
): Promise<{ passwordHash: string } | Reply> {
  const target = await deps.loadTarget(userId);
  if (!target) return fail(404, "user not found");
  if (!hasChangeablePassword(target)) {
    return fail(409, "this account has no password to change (demo or single sign-on user)");
  }
  return { passwordHash: target.passwordHash as string };
}

async function apply(
  deps: PasswordChangeDeps,
  who: PasswordRequest,
  userId: string
): Promise<Reply> {
  const isSelf = who.user.id === userId;
  await deps.save({
    userId,
    passwordHash: await deps.hash(who.body.newPassword),
    keepToken: isSelf ? who.token : null,
    audit: buildPasswordAuditEvent(who.user, userId, deps.now()),
  });
  deps.publishRevoked(userId);
  return { status: 200, body: { success: true } };
}

async function changePassword(
  deps: PasswordChangeDeps,
  req: Request,
  userId: string
): Promise<Reply> {
  const who = await identify(deps, req, userId);
  if (isReply(who)) return who;
  const target = await loadChangeable(deps, userId);
  if (isReply(target)) return target;
  const wrong = await checkCurrent(deps, who.user.id === userId, who.body, target.passwordHash);
  return wrong ?? apply(deps, who, userId);
}

export function makePasswordChangeRoute(
  deps: PasswordChangeDeps
): (req: Request) => Promise<Reply> | null {
  return (req) => {
    const match = new URL(req.url).pathname.match(PASSWORD_PATH);
    if (req.method !== "PUT" || !match) return null;
    return changePassword(deps, req, decodeURIComponent(match[1]));
  };
}

/** GET /users/password-status: which accounts the caller may change a password on. */
export function makePasswordStatusRoute(deps: {
  caller: PasswordChangeDeps["caller"];
  changeableIds: () => Promise<string[]>;
}): (req: Request) => Promise<Reply> | null {
  const visibleTo = (caller: Caller, ids: string[]): string[] =>
    caller.role === "admin" ? ids : ids.filter((id) => id === caller.id);
  return (req) => {
    if (req.method !== "GET" || new URL(req.url).pathname !== "/users/password-status") return null;
    return deps.caller(req).then(async (session) =>
      session
        ? {
            status: 200,
            body: { changeable: visibleTo(session.user, await deps.changeableIds()) },
          }
        : fail(401, "unauthenticated")
    );
  };
}
