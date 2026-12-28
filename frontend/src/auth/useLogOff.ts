import { performLogout } from "@veta/frontend/auth/logout.ts";
import { clearUser } from "@veta/frontend/store/authSlice.ts";
import { useAppDispatch } from "@veta/frontend/store/hooks.ts";
import { useLogoutMutation } from "@veta/frontend/store/userApi.ts";

/** Ends the session and returns to the login page, whatever the server does. */
export function useLogOff(): () => Promise<void> {
  const dispatch = useAppDispatch();
  const [logout] = useLogoutMutation();
  return () =>
    performLogout({
      request: () => logout(),
      cleanups: [
        () => localStorage.removeItem("veta:last-known-user"),
        () => dispatch(clearUser()),
      ],
      navigate: () => globalThis.location.assign("/"),
    });
}
