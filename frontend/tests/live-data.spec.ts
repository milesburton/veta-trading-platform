/**
 * Live data and time limits: session warning (WCAG 2.2.1), reduced motion
 * (2.2.2, 2.3.3) and status messages read out without moving focus (4.1.3).
 * See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import { DEFAULT_TRADER } from "./helpers/GatewayMock.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";

async function signInWithSessionEnding(page: Page, inMs: number): Promise<AppPage> {
  const app = new AppPage(page);
  await app.goto({ user: DEFAULT_TRADER, sessionExpiresInMs: inMs });
  await app.waitForDashboard();
  app.gateway.sendAuthIdentity({ user: DEFAULT_TRADER });
  return app;
}

/** The computed animation of a throwaway element with the given class. */
function animationOf(page: Page, className: string) {
  return page.evaluate((cls) => {
    const el = document.createElement("div");
    el.className = cls;
    document.body.append(el);
    const style = getComputedStyle(el);
    const result = { iterations: style.animationIterationCount, duration: style.animationDuration };
    el.remove();
    return result;
  }, className);
}

test.describe("session time limit (WCAG 2.2.1)", () => {
  test("warns before the session ends and extends it", async ({ page }) => {
    await signInWithSessionEnding(page, 90_000);
    const dialog = page.getByRole("alertdialog", { name: "Your session is about to end" });
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("session-expiry-remaining")).toHaveText(/^1:[0-5]\d$/);
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    await page.getByTestId("session-extend-btn").click();
    await expect(dialog).toBeHidden();
  });

  test("signs out with a notice when nobody answers", async ({ page }) => {
    await signInWithSessionEnding(page, 3_000);
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expect(page.getByTestId("session-expired-banner")).toBeVisible({ timeout: 10_000 });
  });

  test("stays quiet while the session has hours left", async ({ page }) => {
    await signInWithSessionEnding(page, 8 * 60 * 60 * 1000);
    await page.waitForTimeout(500);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
});

test.describe("motion (WCAG 2.2.2, 2.3.3)", () => {
  test("the Reduce motion toggle stops pulsing and flashes", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    const app = new AppPage(page);
    await app.gotoAsTrader();
    expect((await animationOf(page, "animate-pulse")).iterations).toBe("infinite");

    const toggle = page.getByTestId("reduce-motion-toggle").filter({ visible: true });
    if ((await toggle.count()) === 0) {
      await page.getByRole("button", { name: "More controls" }).click();
    }
    await toggle.first().click();
    await expect(page.getByTestId("reduce-motion-toggle").first()).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(page.locator("html")).toHaveAttribute("data-reduce-motion", "");
    expect(await animationOf(page, "animate-pulse")).toEqual({
      iterations: "1",
      duration: "1e-05s",
    });
    expect((await animationOf(page, "flash-green")).duration).toBe("1e-05s");
    expect((await animationOf(page, "animate-spin")).iterations).toBe("infinite");
  });

  test("the operating system's reduce-motion setting is honoured", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const app = new AppPage(page);
    await app.gotoAsTrader();
    expect((await animationOf(page, "animate-pulse")).iterations).toBe("1");
  });
});

test.describe("status messages (WCAG 4.1.3)", () => {
  test("quick trade feedback is read out without taking focus", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    const input = page.getByTestId("quick-trade-input");
    await input.fill("buy 500 aapl @ 200 twap 30m");
    await input.press("Enter");
    await expect(page.getByTestId("live-announcer-polite")).toContainText(/Opened ticket/);
    await expect(input).toBeFocused();
  });
});
