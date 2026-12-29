import type { Page } from "@playwright/test";
import type { AppPage } from "./pages/AppPage.ts";

/**
 * Reloads to the default layout and adds one panel from the picker. Returns
 * false, with the picker closed, when the panel cannot be added (a singleton
 * already open, or not allowed for this persona).
 */
export async function openFreshPanel(page: Page, app: AppPage, panelId: string): Promise<boolean> {
  await page.reload();
  await app.waitForDashboard().catch(() => {});
  await page.getByTestId("component-picker").locator("button").first().click({ timeout: 5_000 });
  const add = page.getByTestId(`add-panel-${panelId}`);
  const usable = (await add.isVisible().catch(() => false)) && (await add.isEnabled());
  if (usable) await add.click({ timeout: 5_000 });
  else await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  return usable;
}
