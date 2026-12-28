import { useSignal } from "@preact/signals-react";
import { formatRemaining, warnDelay } from "@veta/frontend/auth/sessionTimer.ts";
import { useLogOff } from "@veta/frontend/auth/useLogOff.ts";
import { sessionExpired } from "@veta/frontend/store/authSlice.ts";
import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useExtendSessionMutation,
  useGetSessionExpiryQuery,
} from "@veta/frontend/store/userApi.ts";
import { useEffect } from "react";
import { ModalFocusScope } from "./ModalFocusScope.tsx";

function ExpiryDialog({ expiresAt }: { expiresAt: number }) {
  const dispatch = useAppDispatch();
  const [extend, { isLoading }] = useExtendSessionMutation();
  const logOff = useLogOff();
  const remaining = useSignal(expiresAt - Date.now());

  useEffect(() => {
    const id = setInterval(() => {
      remaining.value = expiresAt - Date.now();
      if (remaining.value <= 0) dispatch(sessionExpired());
    }, 1000);
    return () => clearInterval(id);
  }, [expiresAt, remaining, dispatch]);

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/60"
    >
      <ModalFocusScope
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="session-expiry-title"
        aria-describedby="session-expiry-desc"
        data-testid="session-expiry-dialog"
        className="bg-surface border border-divider rounded-lg shadow-2xl w-full max-w-sm mx-4 p-4 flex flex-col gap-3"
      >
        <p id="session-expiry-title" className="text-sm font-semibold text-secondary">
          Your session is about to end
        </p>
        <p id="session-expiry-desc" className="text-xs text-label">
          For security you will be signed out in{" "}
          <span
            className="tabular-nums font-semibold text-secondary"
            data-testid="session-expiry-remaining"
          >
            {formatRemaining(remaining.value)}
          </span>
          . Stay signed in to keep working.
        </p>
        <div className="flex gap-2 justify-end">
          <button
            type="button"
            onClick={() => void logOff()}
            className="px-3 py-1.5 rounded text-xs text-label hover:text-secondary transition-colors"
          >
            Log out
          </button>
          <button
            type="button"
            data-testid="session-extend-btn"
            disabled={isLoading}
            onClick={() => void extend()}
            className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs transition-colors disabled:opacity-50"
          >
            Stay signed in
          </button>
        </div>
      </ModalFocusScope>
    </div>
  );
}

/** Waits until the warning is due, then shows the dialog. Keyed by expiry, so an extension resets it. */
function WarnBefore({ expiresAt }: { expiresAt: number }) {
  const due = useSignal(false);
  useEffect(() => {
    const id = setTimeout(
      () => {
        due.value = true;
      },
      warnDelay(expiresAt, Date.now())
    );
    return () => clearTimeout(id);
  }, [expiresAt, due]);
  return due.value ? <ExpiryDialog expiresAt={expiresAt} /> : null;
}

function SessionExpiryWatch() {
  const { data } = useGetSessionExpiryQuery();
  const expiresAt = data?.expiresAt ? Date.parse(data.expiresAt) : Number.NaN;
  return Number.isFinite(expiresAt) ? <WarnBefore key={expiresAt} expiresAt={expiresAt} /> : null;
}

/**
 * Sessions last 8 hours. Two minutes before the end this asks whether to
 * stay signed in, so nobody loses work to a silent time limit (WCAG 2.2.1).
 */
export function SessionTimeoutWarning() {
  const signedIn = useAppSelector((s) => s.auth.status === "authenticated");
  return signedIn ? <SessionExpiryWatch /> : null;
}
