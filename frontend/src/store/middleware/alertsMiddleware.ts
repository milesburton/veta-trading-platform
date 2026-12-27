import type { Middleware } from "@reduxjs/toolkit";
import { SPREAD_WARNING_THRESHOLD_BPS } from "@veta/frontend/domain/ticket/rules/spreadCheck.ts";
import {
  alertAdded,
  alertDismissed,
  allAlertsDismissed,
} from "@veta/frontend/store/alertsSlice.ts";
import type { KillBlock } from "@veta/frontend/store/killSwitchSlice.ts";
import { allBlocksCleared, blockAdded } from "@veta/frontend/store/killSwitchSlice.ts";
import { orderBookUpdated } from "@veta/frontend/store/marketSlice.ts";
import { orderPatched } from "@veta/frontend/store/ordersSlice.ts";
import type { OrderBookSnapshot } from "@veta/frontend/types.ts";

const _origin = typeof window !== "undefined" ? globalThis.location.origin : "";
const ALERTS_URL = `${_origin}/api/gateway/alerts`;

function postAlert(alert: {
  id: string;
  severity: string;
  source: string;
  message: string;
  detail?: string;
  ts: number;
}) {
  fetch(ALERTS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(alert),
  }).catch(() => {});
}

function dismissAlert(id: string) {
  fetch(`${ALERTS_URL}/${id}/dismiss`, {
    method: "PUT",
    credentials: "include",
  }).catch(() => {});
}

function dismissAllAlerts() {
  fetch(`${ALERTS_URL}/dismiss-all`, {
    method: "PUT",
    credentials: "include",
  }).catch(() => {});
}

function spreadBps(book: OrderBookSnapshot): number | null {
  const bid = book.bids[0]?.price;
  const ask = book.asks[0]?.price;
  if (bid === undefined || ask === undefined || !Number.isFinite(book.mid) || book.mid <= 0) {
    return null;
  }
  const bps = ((ask - bid) / book.mid) * 10_000;
  return Number.isFinite(bps) ? bps : null;
}

const userScopeDetail = (b: KillBlock, viewerId: string | undefined): string =>
  b.targetUserId === viewerId
    ? "your trading is halted"
    : `trading halted for ${b.targetUserId ?? "a user"}`;

const SCOPE_DETAIL: Record<string, (b: KillBlock, viewerId: string | undefined) => string> = {
  all: () => "all orders halted",
  user: userScopeDetail,
};

/** Says whose trading stopped, so nobody mistakes another user's halt for their own (#1607). */
const killScopeDetail = (b: KillBlock, viewerId: string | undefined): string =>
  SCOPE_DETAIL[b.scope]?.(b, viewerId) ?? `${b.scope}: ${b.scopeValues.join(", ")}`;

export const alertsMiddleware: Middleware = (storeAPI) => {
  const spreadAlertedAssets = new Set<string>();

  if (typeof window !== "undefined") {
    globalThis.addEventListener("workspace-save-error", () => {
      storeAPI.dispatch(
        alertAdded({
          severity: "INFO",
          source: "workspace",
          message: "Workspace save failed, your layout changes may not have been persisted.",
          ts: Date.now(),
        })
      );
    });
  }

  return (next) => (action) => {
    const result = next(action);

    if (blockAdded.match(action) && action.payload.fromGateway) {
      const b = action.payload;
      const viewer = (storeAPI.getState() as { auth?: { user?: { id: string } | null } }).auth
        ?.user;
      const scopeDetail = killScopeDetail(b, viewer?.id);
      const detail = b.reason ? `Issued by ${b.issuedBy}: ${b.reason}` : `Issued by ${b.issuedBy}`;
      storeAPI.dispatch(
        alertAdded({
          severity: "CRITICAL",
          source: "kill-switch",
          message: `Kill switch activated, ${scopeDetail}`,
          detail,
          ts: b.issuedAt,
          relatedTopic: "orders.kill",
          relatedAt: b.issuedAt,
        })
      );
    }

    if (allBlocksCleared.match(action)) {
      storeAPI.dispatch(
        alertAdded({
          severity: "INFO",
          source: "kill-switch",
          message: "Kill switch cleared, trading resumed",
          ts: Date.now(),
          relatedTopic: "orders.resume",
        })
      );
    }

    if (orderBookUpdated.match(action)) {
      const state = storeAPI.getState() as { ui: { selectedAsset: string | null } };
      const asset = state.ui.selectedAsset;
      const book = asset ? action.payload[asset] : undefined;
      if (asset && book) {
        const bps = spreadBps(book);
        if (bps !== null && bps >= SPREAD_WARNING_THRESHOLD_BPS) {
          if (!spreadAlertedAssets.has(asset)) {
            spreadAlertedAssets.add(asset);
            storeAPI.dispatch(
              alertAdded({
                severity: "WARNING",
                source: "market-data",
                message: `${asset} bid-ask spread is ${bps.toFixed(0)} bps, wider than normal`,
                ts: Date.now(),
              })
            );
          }
        } else {
          spreadAlertedAssets.delete(asset);
        }
      }
    }

    if (orderPatched.match(action) && action.payload.patch.status === "rejected") {
      storeAPI.dispatch(
        alertAdded({
          severity: "WARNING",
          source: "order",
          message: "Order rejected by risk engine",
          detail: action.payload.id,
          ts: Date.now(),
          relatedEventId: action.payload.id,
          relatedTopic: "orders.rejected",
          relatedAt: Date.now(),
        })
      );
    }

    if (alertAdded.match(action)) {
      const state = storeAPI.getState() as {
        auth: { user: { id: string } | null };
        alerts: {
          alerts: Array<{
            id: string;
            severity: string;
            source: string;
            message: string;
            detail?: string;
            ts: number;
          }>;
        };
      };
      if (action.payload.source !== "service" && state.auth.user) {
        const a = state.alerts.alerts[0];
        if (a) postAlert(a);
      }
    }

    if (alertDismissed.match(action)) {
      dismissAlert(action.payload);
    }

    if (allAlertsDismissed.match(action)) {
      dismissAllAlerts();
    }

    return result;
  };
};
