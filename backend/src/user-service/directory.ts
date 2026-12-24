/** The chat directory: who a user may start a conversation with. */

export interface DirectoryEntry {
  id: string;
  name: string;
  role: string;
  firm: string | null;
}

/** The roles a client may talk to: the people who cover it. */
const CLIENT_FACING = new Set(["trader", "sales", "desk-head"]);

/** Everyone but the caller; a client sees only the desk, never another client. */
export const directoryFor = (
  caller: { id: string; role: string },
  users: DirectoryEntry[]
): DirectoryEntry[] =>
  users.filter(
    (u) => u.id !== caller.id && (caller.role !== "external-client" || CLIENT_FACING.has(u.role))
  );
