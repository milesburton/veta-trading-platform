// risk.breaker fan-out (#1607). A symbol halt affects everyone trading it; a user halt concerns
// that user and the oversight roles only, and carries their P&L, so it must not go to everyone.

interface BreakerEvent {
  scope?: string;
  targetUserId?: string;
}

export interface BreakerSinks {
  all: (msg: unknown) => void;
  user: (userId: string, msg: unknown) => void;
  roles: (roles: string[], msg: unknown) => void;
}

const OVERSIGHT_ROLES = ["admin", "compliance"];

export function fanOutBreaker(value: unknown, sinks: BreakerSinks): void {
  const event = value as BreakerEvent;
  const msg = { event: "riskBreaker", data: value };
  if (event.scope !== "user") return sinks.all(msg);
  if (event.targetUserId) sinks.user(event.targetUserId, msg);
  sinks.roles(OVERSIGHT_ROLES, msg);
}
