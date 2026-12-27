import { parseMask, viewerHeaders } from "#veta/entitlements";
import type { AuthResult } from "./context.ts";

/** Who is asking, for services that filter rows with `canSee` (ADR 0022). */
export const viewerOf = (auth: AuthResult): Record<string, string> =>
  viewerHeaders({
    id: auth.user.id,
    role: auth.user.role,
    mask: parseMask(auth.limits.entitlements),
  });

/** Viewer headers for a signed-in caller; none for a public route. */
export const actorHeaders = (actor: AuthResult | null): Record<string, string> =>
  actor ? viewerOf(actor) : {};
