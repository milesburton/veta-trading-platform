import { useSignal } from "@preact/signals-react";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useChangePasswordMutation,
  useGetPasswordStatusQuery,
} from "@veta/frontend/store/userApi.ts";
import type { FormEvent } from "react";
import { Announce } from "./LiveAnnouncer.tsx";

const MIN_PASSWORD_LENGTH = 8;

export function validationMessage(newPassword: string, confirm: string): string | null {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return newPassword === confirm ? null : "The new passwords do not match.";
}

export function serverMessage(error: unknown): string {
  const data = (error as { data?: { error?: unknown } } | undefined)?.data;
  return typeof data?.error === "string" ? data.error : "Could not change the password.";
}

const INPUT =
  "w-full bg-surface border border-panel rounded px-2 py-1 text-xs text-primary focus:outline-none focus:border-muted";

interface FieldProps {
  label: string;
  value: string;
  testId: string;
  autoComplete: "current-password" | "new-password";
  onChange: (value: string) => void;
}

function PasswordField({ label, value, testId, autoComplete, onChange }: FieldProps) {
  return (
    <label className="block space-y-0.5">
      <span className="text-[10px] text-muted">{label}</span>
      <input
        type="password"
        autoComplete={autoComplete}
        className={INPUT}
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

interface ChangePasswordFormProps {
  userId: string;
  requireCurrent: boolean;
  onDone?: () => void;
}

export function ChangePasswordForm({ userId, requireCurrent, onDone }: ChangePasswordFormProps) {
  const [changePassword, { isLoading }] = useChangePasswordMutation();
  const current = useSignal("");
  const next = useSignal("");
  const confirm = useSignal("");
  const message = useSignal<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const invalid = validationMessage(next.value, confirm.value);
    if (invalid) {
      message.value = { ok: false, text: invalid };
      return;
    }
    const result = await changePassword({
      userId,
      newPassword: next.value,
      ...(requireCurrent ? { currentPassword: current.value } : {}),
    });
    message.value =
      "error" in result
        ? { ok: false, text: serverMessage(result.error) }
        : { ok: true, text: "Password changed." };
    if (!("error" in result)) onDone?.();
  }

  return (
    <form onSubmit={submit} className="space-y-2" data-testid={`password-form-${userId}`}>
      {requireCurrent && (
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={current.value}
          testId="password-current"
          onChange={(v) => (current.value = v)}
        />
      )}
      <PasswordField
        label="New password"
        autoComplete="new-password"
        value={next.value}
        testId="password-new"
        onChange={(v) => (next.value = v)}
      />
      <PasswordField
        label="Confirm new password"
        autoComplete="new-password"
        value={confirm.value}
        testId="password-confirm"
        onChange={(v) => (confirm.value = v)}
      />
      {message.value && (
        <div
          data-testid="password-message"
          className={`text-[10px] ${message.value.ok ? "text-emerald-400" : "text-red-400"}`}
        >
          {message.value.text}
          <Announce message={message.value.text} />
        </div>
      )}
      <button
        type="submit"
        disabled={isLoading}
        data-testid="password-submit"
        className="px-2 py-1 text-[10px] rounded border border-divider hover:border-muted text-secondary disabled:opacity-50"
      >
        {requireCurrent ? "Change password" : "Reset password"}
      </button>
    </form>
  );
}

/** Admin panel section: reset the password of any account that has one. */
export function AdminPasswordSection() {
  const user = useAppSelector((s) => s.auth.user);
  const isAdmin = user?.role === "admin";
  const { data } = useGetPasswordStatusQuery(undefined, { skip: !isAdmin });
  const selected = useSignal<string | null>(null);
  if (!isAdmin) return null;
  const ids = data?.changeable ?? [];

  return (
    <div data-testid="admin-passwords">
      <div className="text-[10px] font-semibold text-muted uppercase tracking-wider mb-2">
        Passwords
      </div>
      <div className="border border-panel rounded divide-y divide-panel">
        {ids.length === 0 && (
          <div className="p-3 text-[10px] text-muted">
            No accounts with a password. Demo and single sign-on users have none.
          </div>
        )}
        {ids.map((id) => (
          <div key={id} className="p-3 space-y-2 bg-surface/40">
            <div className="flex items-center justify-between">
              <span className="font-mono text-secondary">{id}</span>
              <button
                type="button"
                data-testid={`password-reset-${id}`}
                onClick={() => (selected.value = selected.value === id ? null : id)}
                className="px-2 py-0.5 text-[10px] rounded border border-divider hover:border-muted text-secondary"
              >
                {selected.value === id ? "Cancel" : "Reset password"}
              </button>
            </div>
            {selected.value === id && (
              <ChangePasswordForm
                userId={id}
                requireCurrent={id === user?.id}
                onDone={() => (selected.value = null)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Header button for users whose own account has a password. */
export function HeaderPasswordButton() {
  const user = useAppSelector((s) => s.auth.user);
  const open = useSignal(false);
  const { data } = useGetPasswordStatusQuery(undefined, { skip: !user });
  const canChange = [user, data?.changeable.includes(user?.id ?? "")].every(Boolean);
  if (!canChange || !user) return null;

  return (
    <span className="relative">
      <button
        type="button"
        title="Change password"
        data-testid="change-password-btn"
        aria-expanded={open.value}
        onClick={() => (open.value = !open.value)}
        className="text-label hover:text-secondary transition-colors text-[10px] leading-none px-1.5 py-0.5 border border-divider hover:border-muted rounded"
      >
        Password
      </button>
      {open.value && (
        <div
          data-testid="change-password-popover"
          className="absolute right-0 top-full mt-1 z-50 w-56 p-3 bg-surface border border-panel rounded shadow-lg"
        >
          <ChangePasswordForm userId={user.id} requireCurrent onDone={() => (open.value = false)} />
        </div>
      )}
    </span>
  );
}
