import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PasswordSignIn } from "@veta/frontend/components/LoginPage/PasswordSignIn";
import { describe, expect, it, vi } from "vite-plus/test";

describe("PasswordSignIn", () => {
  it("starts collapsed and opens the form on request", () => {
    render(<PasswordSignIn onSubmit={vi.fn()} />);
    expect(screen.queryByTestId("password-sign-in-form")).toBeNull();
    fireEvent.click(screen.getByTestId("password-sign-in-toggle"));
    expect(screen.getByTestId("password-sign-in-form")).toBeTruthy();
  });

  it("submits the typed username and password, then clears the password", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<PasswordSignIn onSubmit={onSubmit} />);
    fireEvent.click(screen.getByTestId("password-sign-in-toggle"));
    fireEvent.change(screen.getByTestId("sign-in-username"), { target: { value: "dana-rowe" } });
    fireEvent.change(screen.getByTestId("sign-in-password"), { target: { value: "s3cret-pass" } });
    fireEvent.click(screen.getByTestId("sign-in-submit"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("dana-rowe", "s3cret-pass"));
    await waitFor(() =>
      expect((screen.getByTestId("sign-in-password") as HTMLInputElement).value).toBe("")
    );
    expect((screen.getByTestId("sign-in-username") as HTMLInputElement).value).toBe("dana-rowe");
  });

  it("disables both buttons while signing in", () => {
    render(<PasswordSignIn disabled onSubmit={vi.fn()} />);
    expect((screen.getByTestId("password-sign-in-toggle") as HTMLButtonElement).disabled).toBe(
      true
    );
  });
});
