import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import {
  buildPasswordAuditEvent,
  hasChangeablePassword,
  makePasswordChangeRoute,
  makePasswordStatusRoute,
  type PasswordChangeDeps,
  type PasswordSave,
  type PasswordTarget,
} from "../user-service/password-change.ts";

interface Harness {
  deps: PasswordChangeDeps;
  saved: PasswordSave[];
  revoked: string[];
}

const LOCAL: PasswordTarget = { passwordHash: "hash:old-secret", authSource: "local" };

function harness(
  caller: { id: string; role: string } | null,
  targets: Record<string, PasswordTarget> = { dana: LOCAL }
): Harness {
  const saved: PasswordSave[] = [];
  const revoked: string[] = [];
  const deps: PasswordChangeDeps = {
    caller: () => Promise.resolve(caller ? { user: caller, token: "tok-self" } : null),
    loadTarget: (id) => Promise.resolve(targets[id] ?? null),
    verify: (pw, hash) => Promise.resolve(hash === `hash:${pw}`),
    hash: (pw) => Promise.resolve(`hash:${pw}`),
    save: (change) => {
      saved.push(change);
      return Promise.resolve();
    },
    publishRevoked: (id) => revoked.push(id),
    now: () => 1_000,
  };
  return { deps, saved, revoked };
}

function put(userId: string, body: unknown): Request {
  return new Request(`http://user-service/users/${userId}/password`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function call(h: Harness, req: Request) {
  const pending = makePasswordChangeRoute(h.deps)(req);
  return pending === null ? null : await pending;
}

test("[password] ignores other paths and methods", async () => {
  const h = harness({ id: "dana", role: "trader" });
  assertEquals(await call(h, new Request("http://user-service/users/dana/password")), null);
  assertEquals(
    await call(h, new Request("http://user-service/users/dana/limits", { method: "PUT" })),
    null
  );
});

test("[password] a user changes their own password with the current one", async () => {
  const h = harness({ id: "dana", role: "trader" });
  const reply = await call(
    h,
    put("dana", { currentPassword: "old-secret", newPassword: "new-secret-1" })
  );
  assertEquals(reply, { status: 200, body: { success: true } });
  const [save] = h.saved;
  assertEquals(save.passwordHash, "hash:new-secret-1");
  assertEquals(save.keepToken, "tok-self");
  assertEquals(save.audit.action, "account_password_change");
  assertEquals(h.revoked, ["dana"]);
});

test("[password] a wrong or missing current password is refused", async () => {
  const h = harness({ id: "dana", role: "trader" });
  const wrong = await call(
    h,
    put("dana", { currentPassword: "nope", newPassword: "new-secret-1" })
  );
  const missing = await call(h, put("dana", { newPassword: "new-secret-1" }));
  assertEquals([wrong?.status, missing?.status], [403, 403]);
  assertEquals(h.saved.length, 0);
});

test("[password] an admin resets another user's password and ends all their sessions", async () => {
  const h = harness({ id: "admin", role: "admin" });
  const reply = await call(h, put("dana", { newPassword: "reset-secret" }));
  assertEquals(reply?.status, 200);
  const [save] = h.saved;
  assertEquals(save.keepToken, null);
  assertEquals(save.audit, {
    actorId: "admin",
    actorRole: "admin",
    action: "account_password_reset",
    target: "dana",
    detail: {},
    ts: 1_000,
  });
});

test("[password] other users cannot change someone else's password", async () => {
  const h = harness({ id: "erin", role: "desk-head" });
  assertEquals((await call(h, put("dana", { newPassword: "new-secret-1" })))?.status, 403);
  assertEquals((await call(harness(null), put("dana", { newPassword: "x" })))?.status, 401);
});

test("[password] rejects short passwords, unknown users and accounts without a password", async () => {
  const admin = { id: "admin", role: "admin" };
  const targets = {
    dana: LOCAL,
    alice: { passwordHash: null, authSource: "local" },
    sso: { passwordHash: "hash:x", authSource: "oidc" },
  };
  const h = harness(admin, targets);
  const results = await Promise.all([
    call(h, put("dana", { newPassword: "short" })),
    call(h, put("ghost", { newPassword: "long-enough" })),
    call(h, put("alice", { newPassword: "long-enough" })),
    call(h, put("sso", { newPassword: "long-enough" })),
    call(h, new Request("http://user-service/users/dana/password", { method: "PUT", body: "{" })),
  ]);
  assertEquals(
    results.map((r) => r?.status),
    [400, 404, 409, 409, 400]
  );
  assertEquals(h.saved.length, 0);
});

test("[password] hasChangeablePassword needs a stored hash on a local account", () => {
  assertEquals(hasChangeablePassword(LOCAL), true);
  assertEquals(hasChangeablePassword({ passwordHash: null, authSource: "local" }), false);
  assertEquals(hasChangeablePassword({ passwordHash: "h", authSource: "oidc" }), false);
  assertEquals(hasChangeablePassword(null), false);
});

test("[password] buildPasswordAuditEvent distinguishes a change from a reset", () => {
  assertEquals(
    buildPasswordAuditEvent({ id: "a", role: "trader" }, "a", 1).action,
    "account_password_change"
  );
  assertEquals(
    buildPasswordAuditEvent({ id: "b", role: "admin" }, "a", 1).action,
    "account_password_reset"
  );
});

test("[password-status] admins see every changeable account, others only themselves", async () => {
  const ids = () => Promise.resolve(["dana", "erin"]);
  const status = (caller: { id: string; role: string } | null) =>
    makePasswordStatusRoute({
      caller: () => Promise.resolve(caller ? { user: caller, token: "t" } : null),
      changeableIds: ids,
    })(new Request("http://user-service/users/password-status"));
  assertEquals(await status({ id: "admin", role: "admin" }), {
    status: 200,
    body: { changeable: ["dana", "erin"] },
  });
  assertEquals(await status({ id: "dana", role: "trader" }), {
    status: 200,
    body: { changeable: ["dana"] },
  });
  assertEquals(await status({ id: "alice", role: "trader" }), {
    status: 200,
    body: { changeable: [] },
  });
  assertEquals((await status(null))?.status, 401);
  const route = makePasswordStatusRoute({
    caller: () => Promise.resolve(null),
    changeableIds: ids,
  });
  assertEquals(
    route(new Request("http://user-service/users/password-status", { method: "POST" })),
    null
  );
});
