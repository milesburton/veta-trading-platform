import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AdminPasswordSection,
  ChangePasswordForm,
  HeaderPasswordButton,
  serverMessage,
  validationMessage,
} from "@veta/frontend/components/PasswordChange";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({
  user: { id: "dana", role: "trader" } as { id: string; role: string } | null,
  changeable: ["dana"] as string[],
  changePassword: vi.fn(),
}));

vi.mock("../../store/userApi.ts", () => ({
  useGetPasswordStatusQuery: () => ({ data: { changeable: h.changeable } }),
  useChangePasswordMutation: () => [h.changePassword, { isLoading: false }],
}));

vi.mock("../../store/hooks.ts", () => ({
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ auth: { user: h.user } }),
}));

function type(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

beforeEach(() => {
  h.user = { id: "dana", role: "trader" };
  h.changeable = ["dana"];
  h.changePassword.mockReset();
  h.changePassword.mockResolvedValue({ data: { success: true } });
});

describe("validationMessage / serverMessage", () => {
  it("requires length and a matching confirmation", () => {
    expect(validationMessage("short", "short")).toMatch(/at least 8/);
    expect(validationMessage("long-enough", "different")).toMatch(/do not match/);
    expect(validationMessage("long-enough", "long-enough")).toBeNull();
  });

  it("uses the server's error text when there is one", () => {
    expect(serverMessage({ status: 403, data: { error: "current password is incorrect" } })).toBe(
      "current password is incorrect"
    );
    expect(serverMessage({ status: 500 })).toBe("Could not change the password.");
  });
});

describe("ChangePasswordForm", () => {
  it("sends the current and new password for an own change", async () => {
    const onDone = vi.fn();
    render(<ChangePasswordForm userId="dana" requireCurrent onDone={onDone} />);
    type("password-current", "old-secret");
    type("password-new", "new-secret-1");
    type("password-confirm", "new-secret-1");
    fireEvent.click(screen.getByTestId("password-submit"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(h.changePassword).toHaveBeenCalledWith({
      userId: "dana",
      currentPassword: "old-secret",
      newPassword: "new-secret-1",
    });
    expect(screen.getByTestId("password-message").textContent).toBe("Password changed.");
  });

  it("does not submit a mismatched confirmation", () => {
    render(<ChangePasswordForm userId="dana" requireCurrent />);
    type("password-new", "new-secret-1");
    type("password-confirm", "new-secret-2");
    fireEvent.click(screen.getByTestId("password-submit"));
    expect(h.changePassword).not.toHaveBeenCalled();
    expect(screen.getByTestId("password-message").textContent).toMatch(/do not match/);
  });

  it("shows the server error and omits the current password for a reset", async () => {
    h.changePassword.mockResolvedValue({ error: { status: 409, data: { error: "no password" } } });
    render(<ChangePasswordForm userId="erin" requireCurrent={false} />);
    expect(screen.queryByTestId("password-current")).toBeNull();
    type("password-new", "reset-secret");
    type("password-confirm", "reset-secret");
    fireEvent.click(screen.getByTestId("password-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("password-message").textContent).toBe("no password")
    );
    expect(h.changePassword).toHaveBeenCalledWith({ userId: "erin", newPassword: "reset-secret" });
  });
});

describe("AdminPasswordSection", () => {
  it("renders nothing for non-admins", () => {
    const { container } = render(<AdminPasswordSection />);
    expect(container.innerHTML).toBe("");
  });

  it("lets an admin open a reset form per account", () => {
    h.user = { id: "admin", role: "admin" };
    h.changeable = ["dana", "erin"];
    render(<AdminPasswordSection />);
    fireEvent.click(screen.getByTestId("password-reset-erin"));
    expect(screen.getByTestId("password-form-erin")).toBeTruthy();
    expect(screen.queryByTestId("password-current")).toBeNull();
  });

  it("explains when no account has a password", () => {
    h.user = { id: "admin", role: "admin" };
    h.changeable = [];
    render(<AdminPasswordSection />);
    expect(screen.getByTestId("admin-passwords").textContent).toMatch(
      /No accounts with a password/
    );
  });
});

describe("HeaderPasswordButton", () => {
  it("shows for a user whose account has a password and opens the form", () => {
    render(<HeaderPasswordButton />);
    fireEvent.click(screen.getByTestId("change-password-btn"));
    expect(screen.getByTestId("change-password-popover")).toBeTruthy();
    expect(screen.getByTestId("password-current")).toBeTruthy();
  });

  it("is hidden for demo users without a password", () => {
    h.changeable = [];
    render(<HeaderPasswordButton />);
    expect(screen.queryByTestId("change-password-btn")).toBeNull();
  });
});
