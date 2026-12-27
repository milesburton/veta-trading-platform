import { afterAll, beforeEach, vi } from "vitest";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import { hashPassword } from "../user-service/credentials.ts";

type Handler = (req: Request) => Promise<Response>;

const h = vi.hoisted(() => ({
  handler: undefined as undefined | ((req: Request) => Promise<Response>),
  rules: [] as Array<[RegExp, (params: unknown[]) => unknown[][]]>,
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  send: vi.fn(),
}));

vi.mock("#veta/bootstrap", () => ({}));
vi.mock("#veta/http", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  serveFetch: (_options: unknown, handler: Handler) => {
    h.handler = handler;
  },
}));
vi.mock("#veta/messaging", () => ({
  createProducer: () => Promise.resolve({ send: h.send }),
}));
vi.mock("#veta/db", () => ({
  usersPool: {
    connect: () =>
      Promise.resolve({
        queryArray: (sql: string, params: unknown[] = []) => {
          h.queries.push({ sql, params });
          const rule = h.rules.find(([pattern]) => pattern.test(sql));
          return Promise.resolve({ rows: rule ? rule[1](params) : [] });
        },
        release: () => {},
      }),
  },
}));

vi.stubEnv("OAUTH2_SHARED_SECRET", "shared-secret-value");
h.send.mockResolvedValue(undefined);
await import("../user-service/user-service.ts");
await vi.waitFor(() => assert(h.handler));

afterAll(() => {
  vi.unstubAllEnvs();
});

const oldHash = await hashPassword("old-secret");

beforeEach(() => {
  h.queries.length = 0;
  h.send.mockClear();
  h.rules = [
    [/FROM users\.sessions s JOIN users\.users/, () => [["dana", "Dana", "trader", "x", null]]],
    [/SELECT password_hash, auth_source FROM users\.users/, () => [[oldHash, "local"]]],
    [/SELECT id FROM users\.users WHERE password_hash IS NOT NULL/, () => [["dana"]]],
  ];
});

const call = (method: string, path: string, body?: unknown): Promise<Response> => {
  const handler = h.handler;
  if (!handler) throw new Error("handler not registered");
  return handler(
    new Request(`http://user-service${path}`, {
      method,
      headers: { "Content-Type": "application/json", cookie: "veta_user=tok-dana" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
};

test("[user-service password] own change stores a new hash, keeps this session and revokes the rest", async () => {
  const res = await call("PUT", "/users/dana/password", {
    currentPassword: "old-secret",
    newPassword: "new-secret-1",
  });
  assertEquals(res.status, 200);
  const sqls = h.queries.map((q) => q.sql);
  const update = h.queries.find((q) => q.sql.startsWith("UPDATE users.users SET password_hash"));
  const del = h.queries.find((q) => q.sql.startsWith("DELETE FROM users.sessions"));
  assert(update);
  assert(del);
  assert(String(update.params[0]).length > 20);
  assertEquals(update.params[1], "dana");
  assertEquals(del.params, ["dana", "tok-dana"]);
  assert(sqls.some((s) => s.includes("INSERT INTO audit.events")));
  assert(sqls.includes("COMMIT"));
  await vi.waitFor(() =>
    assert(
      h.send.mock.calls.some(([topic, v]) => topic === "user.session" && v.event === "revoked")
    )
  );
});

test("[user-service password] a wrong current password changes nothing", async () => {
  const res = await call("PUT", "/users/dana/password", {
    currentPassword: "wrong",
    newPassword: "new-secret-1",
  });
  assertEquals(res.status, 403);
  assertEquals(
    h.queries.some((q) => q.sql.startsWith("UPDATE users.users")),
    false
  );
});

test("[user-service password] password-status lists the caller's own changeable account", async () => {
  const res = await call("GET", "/users/password-status");
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { changeable: ["dana"] });
});
