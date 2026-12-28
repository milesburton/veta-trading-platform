/**
 * Keyboard-only flows (WCAG 2.1.1, 2.4.3). The accessibility gate checks
 * that controls are reachable; these check that the main layout and dialog
 * actions work from the keyboard. See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import { AppPage } from "./helpers/pages/AppPage.ts";

async function addPanelByKeyboard(page: Page, panelId: string) {
  await page.getByTestId("component-picker").locator("button").first().focus();
  await page.keyboard.press("Enter");
  await page.getByTestId(`add-panel-${panelId}`).focus();
  await page.keyboard.press("Enter");
}

test.describe("keyboard-only layout control", () => {
  test("adds a panel, switches tabs and closes a tab without the mouse", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    const tabBars = page.locator(".flexlayout__tabset_tabbar_inner");
    const newsTabs = tabBars.getByTestId("tab-select").filter({ hasText: /^News/ });
    await expect(newsTabs).toHaveCount(0);

    await addPanelByKeyboard(page, "news");
    await expect(newsTabs).toHaveCount(1);

    const unselected = tabBars.locator('[data-testid="tab-select"][aria-current="false"]').first();
    const name = (await unselected.textContent()) ?? "";
    await unselected.focus();
    await page.keyboard.press("Enter");
    await expect(
      tabBars.locator('[data-testid="tab-select"][aria-current="true"]', { hasText: name }).first()
    ).toBeVisible();

    // flexlayout only shows the close button on the selected tab.
    await newsTabs.first().focus();
    await page.keyboard.press("Enter");
    await expect(newsTabs.first()).toHaveAttribute("aria-current", "true");

    const close = tabBars.getByRole("button", { name: /^Close News/ }).first();
    await close.focus();
    await page.keyboard.press("Enter");
    await expect(newsTabs).toHaveCount(0);
  });

  test("off-screen tab drag images are out of the focus order", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    await expect(page.locator(".flexlayout__layout_tab_stamps")).toHaveAttribute("inert", "");
  });

  test("Escape closes the panel picker", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    await page.getByTestId("component-picker").locator("button").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("add-panel-news")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("add-panel-news")).toBeHidden();
  });
});

test.describe("keyboard shortcuts", () => {
  test("Tab moves focus; single-key shortcuts can be switched off", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

    const overlay = page.getByTestId("shortcuts-overlay");
    await page.keyboard.press("Shift+Slash");
    await expect(overlay).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(overlay).toBeHidden();

    await page.keyboard.press("Control+Slash");
    await expect(overlay).toBeVisible();
    const toggle = page.getByTestId("single-key-shortcuts-toggle");
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(overlay).toBeHidden();

    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await page.keyboard.press("Shift+Slash");
    await expect(overlay).toBeHidden();
  });
});

test.describe("keyboard-only dialogs", () => {
  test("Kill Switch dialog takes focus, keeps Tab inside and returns focus", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    const opener = page.getByTestId("kill-switch-btn");
    await opener.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByTestId("kill-switch-dialog");
    await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);

    for (let i = 0; i < 40; i++) await page.keyboard.press("Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});
