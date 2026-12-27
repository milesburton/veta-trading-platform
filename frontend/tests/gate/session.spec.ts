import { expect, test } from "@playwright/test";

const SESSIONS_ME = "/api/gateway/api/user-service/sessions/me";
const OWN_LIMITS = "/api/gateway/api/user-service/users/alice/limits";

test.describe("deploy-gate session", () => {
  test("a reload keeps the session and log out ends it", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("login-page")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("persona-alice").click();
    await expect(page.getByTestId("app-header")).toBeVisible({ timeout: 30_000 });

    const before = await context.cookies();
    const session = before.find((c) => c.name === "veta_user");
    expect(session, "login should set the veta_user cookie").toBeDefined();
    expect((await context.request.get(SESSIONS_ME)).status()).toBe(200);
    // user-service routes that read the caller from the cookie, e.g. own limits.
    expect((await context.request.get(OWN_LIMITS)).status()).toBe(200);

    await page.reload();
    await expect(page.getByTestId("app-header")).toBeVisible({ timeout: 30_000 });

    await page.getByTestId("logout-btn").click();
    await expect(page.getByTestId("login-page")).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByTestId("login-page")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("logout-btn")).not.toBeVisible();

    const after = await context.cookies();
    expect(after.find((c) => c.name === "veta_user")).toBeUndefined();
    expect((await context.request.get(SESSIONS_ME)).status()).toBe(401);

    // The old token must be dead on the server too, not just dropped by the browser.
    const replay = await browser.newContext();
    await replay.addCookies(before.filter((c) => c.name === "veta_user"));
    expect((await replay.request.get(SESSIONS_ME)).status()).toBe(401);

    await replay.close();
    await context.close();
  });
});
