// Guest sign-in (#1574): provisioning runs in one transaction so the guest purge, which deletes
// guests with no session, can never catch a guest between its user row and its session.

interface TxClient {
  queryArray(sql: string, args?: unknown[]): Promise<unknown>;
}

const INSERT_GUEST =
  "INSERT INTO users.users (id, name, role, avatar_emoji) VALUES ($1, $1, 'guest', '👤')";

/** Creates the guest user and its session together; null (rolled back) if no session results. */
export async function provisionGuest<C extends TxClient, S>(
  client: C,
  guestId: string,
  createSession: (client: C, userId: string) => Promise<S | null>
): Promise<S | null> {
  await client.queryArray("BEGIN");
  try {
    await client.queryArray(INSERT_GUEST, [guestId]);
    const session = await createSession(client, guestId);
    await client.queryArray(session ? "COMMIT" : "ROLLBACK");
    return session;
  } catch (err) {
    await client.queryArray("ROLLBACK").catch(() => {});
    throw err;
  }
}

/** Where a guest sign-in came from, for finding scripted callers. */
export function guestOrigin(
  guestId: string,
  headers: Headers
): { userId: string; userAgent: string; forwardedFor: string } {
  return {
    userId: guestId,
    userAgent: headers.get("user-agent") ?? "",
    forwardedFor: headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for") ?? "",
  };
}
