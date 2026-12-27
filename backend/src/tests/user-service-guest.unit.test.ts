import { test } from "#veta/test";
import { assertEquals, assertRejects } from "#veta/test-assert";
import { guestOrigin, provisionGuest } from "../user-service/guest.ts";

function recordingClient(failOn?: string) {
  const sql: string[] = [];
  return {
    sql,
    queryArray: (q: string) => {
      sql.push(q.split(" ")[0]);
      return failOn && q.startsWith(failOn)
        ? Promise.reject(new Error("boom"))
        : Promise.resolve({});
    },
  };
}

test("[guest] the user row and session commit together", async () => {
  const client = recordingClient();
  const session = await provisionGuest(client, "guest-1", () => Promise.resolve({ token: "t" }));
  assertEquals(session, { token: "t" });
  assertEquals(client.sql, ["BEGIN", "INSERT", "COMMIT"]);
});

test("[guest] no session rolls the guest back", async () => {
  const client = recordingClient();
  assertEquals(await provisionGuest(client, "guest-1", () => Promise.resolve(null)), null);
  assertEquals(client.sql, ["BEGIN", "INSERT", "ROLLBACK"]);
});

test("[guest] a failed insert rolls back and rethrows", async () => {
  const client = recordingClient("INSERT");
  await assertRejects(() => provisionGuest(client, "guest-1", () => Promise.resolve({})));
  assertEquals(client.sql, ["BEGIN", "INSERT", "ROLLBACK"]);
});

test("[guest] origin prefers Cloudflare's client address", () => {
  const headers = new Headers({
    "user-agent": "probe/1.0",
    "cf-connecting-ip": "203.0.113.9",
    "x-forwarded-for": "10.0.0.1",
  });
  assertEquals(guestOrigin("guest-1", headers), {
    userId: "guest-1",
    userAgent: "probe/1.0",
    forwardedFor: "203.0.113.9",
  });
  assertEquals(guestOrigin("guest-2", new Headers()).forwardedFor, "");
});
