import { useSignal } from "@preact/signals-react";
import type { FormEvent } from "react";

interface PasswordSignInProps {
  disabled?: boolean;
  onSubmit: (username: string, password: string) => Promise<void>;
}

const INPUT =
  "w-full rounded border border-divider bg-page px-3 py-1.5 text-xs text-primary focus:outline-none focus:border-emerald-500";

/** Username and password sign-in for traders that people created (they have a stored password). */
export function PasswordSignIn({ disabled, onSubmit }: PasswordSignInProps) {
  const open = useSignal(false);
  const username = useSignal("");
  const password = useSignal("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSubmit(username.value, password.value);
    password.value = "";
  }

  if (!open.value) {
    return (
      <button
        type="button"
        data-testid="password-sign-in-toggle"
        onClick={() => (open.value = true)}
        disabled={disabled}
        className="w-full inline-flex items-center justify-center rounded border border-divider bg-page px-4 py-2 text-xs text-muted transition-colors hover:text-default hover:border-emerald-500 disabled:opacity-60"
      >
        Sign in with a username and password
      </button>
    );
  }

  return (
    <form
      data-testid="password-sign-in-form"
      onSubmit={submit}
      className="flex flex-col gap-2 rounded border border-divider p-3"
    >
      <label className="flex flex-col gap-0.5">
        <span className="text-[10px] text-muted">Username</span>
        <input
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          data-testid="sign-in-username"
          className={INPUT}
          value={username.value}
          onChange={(e) => (username.value = e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-0.5">
        <span className="text-[10px] text-muted">Password</span>
        <input
          type="password"
          autoComplete="current-password"
          data-testid="sign-in-password"
          className={INPUT}
          value={password.value}
          onChange={(e) => (password.value = e.target.value)}
        />
      </label>
      <button
        type="submit"
        data-testid="sign-in-submit"
        disabled={disabled}
        className="w-full rounded border border-emerald-700 bg-page px-4 py-2 text-sm font-medium text-primary transition-colors hover:border-emerald-500 disabled:opacity-50"
      >
        Sign in
      </button>
    </form>
  );
}
