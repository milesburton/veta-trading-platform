import type { UnknownAction } from "@reduxjs/toolkit";
import { alertAdded } from "@veta/frontend/store/alertsSlice.ts";
import { blockAdded } from "@veta/frontend/store/killSwitchSlice.ts";
import { formatUsd } from "@veta/frontend/utils/format.ts";

export interface BreakerEvent {
  type: "market-move" | "user-pnl";
  scope: "symbol" | "user";
  scopeValue?: string;
  targetUserId?: string;
  observedValue: number;
  threshold: number;
  ts: number;
}

export function formatBreakerReason(
  type: BreakerEvent["type"],
  observedValue: number,
  threshold: number,
  target: string
): string {
  if (type === "market-move") {
    return `${target} moved ${observedValue.toFixed(1)}% (limit ${threshold.toFixed(1)}%)`;
  }
  return `${target} P&L ${formatUsd(observedValue)} breached limit ${formatUsd(threshold)}`;
}

const targetOf = (br: BreakerEvent): string =>
  (br.scope === "symbol" ? br.scopeValue : br.targetUserId) ?? "";

/** A symbol halt, or a halt on the viewer themselves, blocks the viewer's trading. */
const haltsViewer = (br: BreakerEvent, viewerId: string | undefined): boolean =>
  br.scope === "symbol" || br.targetUserId === viewerId;

const blockFor = (br: BreakerEvent, target: string, reason: string): UnknownAction =>
  blockAdded({
    id: `breaker-${br.ts}-${br.scope}-${target}`,
    scope: br.scope,
    scopeValues: br.scope === "symbol" ? [target] : [],
    targetUserId: br.scope === "user" ? target : undefined,
    issuedBy: "circuit-breaker",
    issuedAt: br.ts,
    fromGateway: true,
    reason,
  });

/** Oversight roles hear about another user's halt; it is not their own CRITICAL. */
const oversightAlert = (br: BreakerEvent, target: string, reason: string): UnknownAction =>
  alertAdded({
    severity: "WARNING",
    source: "kill-switch",
    message: `Circuit breaker halted ${target}`,
    detail: reason,
    ts: br.ts,
    relatedTopic: "risk.breaker",
    relatedAt: br.ts,
  });

/** What a breaker event means for this viewer (#1607). */
export function breakerActions(br: BreakerEvent, viewerId: string | undefined): UnknownAction[] {
  const target = targetOf(br);
  if (!target) return [];
  const reason = formatBreakerReason(br.type, br.observedValue, br.threshold, target);
  const action = haltsViewer(br, viewerId)
    ? blockFor(br, target, reason)
    : oversightAlert(br, target, reason);
  return [action];
}
