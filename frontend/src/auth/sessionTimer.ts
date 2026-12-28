/** How long before the session ends the app warns (WCAG 2.2.1 asks for at least 20 seconds). */
export const WARN_BEFORE_MS = 2 * 60 * 1000;

/** Milliseconds from `now` until the warning should show; 0 when it is already due. */
export function warnDelay(expiresAt: number, now: number): number {
  return Math.max(0, expiresAt - WARN_BEFORE_MS - now);
}

/** Time left as m:ss, never below 0:00. */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
