import { createHash, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const USER_SERVICE = "/api/gateway/api/user-service";

async function signIn(request: APIRequestContext, username: string, password: string) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = await request.post(`${USER_SERVICE}/oauth/authorize`, {
    data: {
      client_id: "veta-web",
      username,
      password,
      redirect_uri: "postmessage",
      response_type: "code",
      scope: "openid",
      code_challenge: challenge,
      code_challenge_method: "S256",
    },
  });
  if (!authorize.ok()) return authorize.status();
  const { code } = (await authorize.json()) as { code: string };
  const token = await request.post(`${USER_SERVICE}/oauth/token`, {
    data: {
      client_id: "veta-web",
      code,
      grant_type: "authorization_code",
      redirect_uri: "postmessage",
      code_verifier: verifier,
    },
  });
  return token.status();
}

test.describe("deploy-gate password change", () => {
  test("a registered trader changes their password; old sessions and password stop working", async ({
    browser,
    playwright,
  }) => {
    const username = `gate-pw-${Date.now().toString(36)}`;
    const anon = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    const registered = await anon.post(`${USER_SERVICE}/oauth/register`, {
      data: {
        username,
        password: "first-secret-1",
        name: "Gate Trader",
        archetype: "equity-high-touch",
      },
    });
    expect(registered.status(), await registered.text()).toBe(201);

    const context = await browser.newContext();
    const other = await browser.newContext();
    expect(await signIn(context.request, username, "first-secret-1")).toBe(200);
    expect(await signIn(other.request, username, "first-secret-1")).toBe(200);

    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("change-password-btn")).toBeVisible({ timeout: 30_000 });

    const status = await context.request.get(`${USER_SERVICE}/users/password-status`);
    expect(await status.json()).toEqual({ changeable: [username] });

    const wrong = await context.request.put(`${USER_SERVICE}/users/${username}/password`, {
      data: { currentPassword: "nope-nope", newPassword: "second-secret-2" },
    });
    expect(wrong.status()).toBe(403);

    const changed = await context.request.put(`${USER_SERVICE}/users/${username}/password`, {
      data: { currentPassword: "first-secret-1", newPassword: "second-secret-2" },
    });
    expect(changed.status()).toBe(200);

    // This session survives; the other one is revoked.
    expect((await context.request.get(`${USER_SERVICE}/sessions/me`)).status()).toBe(200);
    await expect
      .poll(async () => (await other.request.get(`${USER_SERVICE}/sessions/me`)).status(), {
        timeout: 15_000,
      })
      .toBe(401);

    const fresh = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    expect(await signIn(fresh, username, "first-secret-1")).not.toBe(200);
    expect(await signIn(fresh, username, "second-secret-2")).toBe(200);

    // The login page form signs in with the new password.
    const formContext = await browser.newContext();
    const formPage = await formContext.newPage();
    await formPage.goto("/");
    await expect(formPage.getByTestId("login-page")).toBeVisible({ timeout: 15_000 });
    await formPage.getByTestId("password-sign-in-toggle").click();
    await formPage.getByTestId("sign-in-username").fill(username);
    await formPage.getByTestId("sign-in-password").fill("first-secret-1");
    await formPage.getByTestId("sign-in-submit").click();
    await expect(formPage.getByTestId("login-error")).toBeVisible({ timeout: 15_000 });
    await formPage.getByTestId("sign-in-password").fill("second-secret-2");
    await formPage.getByTestId("sign-in-submit").click();
    await expect(formPage.getByTestId("logout-btn")).toBeVisible({ timeout: 30_000 });
    await formContext.close();

    // Another trader may not change it.
    const alice = await browser.newContext();
    const alicePage = await alice.newPage();
    await alicePage.goto("/");
    await expect(alicePage.getByTestId("login-page")).toBeVisible({ timeout: 15_000 });
    await expect(alicePage.getByTestId("persona-alice")).toBeVisible({ timeout: 30_000 });
    await alicePage.getByTestId("persona-alice").click();
    await expect(alicePage.getByTestId("app-header")).toBeVisible({ timeout: 30_000 });
    const forbidden = await alice.request.put(`${USER_SERVICE}/users/${username}/password`, {
      data: { newPassword: "hijack-secret" },
    });
    expect(forbidden.status()).toBe(403);

    await Promise.all([anon, fresh].map((c) => c.dispose()));
    await Promise.all([context, other, alice].map((c) => c.close()));
  });
});
