/**
 * What a screen reader is given: landmarks and a skip link (1.3.1, 2.4.1), a
 * page title and headings that name the workspace and each panel (2.4.2, 2.4.6),
 * names without decorative symbols and no unnamed images (1.1.1, 4.1.2), and
 * order ticket errors tied to their fields (3.3.1).
 * See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import { DEFAULT_LIMITS } from "./helpers/constants.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";
import { ALL_PANEL_IDS } from "./helpers/panelIds.ts";

const ADMIN_EXCLUDED = new Set(["order-ticket", "basket-order", "sales-workbench", "client-rfq"]);

/** Symbols allowed in a control's name: they carry meaning, as in "Qty (±)". */
const MEANINGFUL = new Set(["+", "<", "=", ">", "±", "%", "~", "|"]);

const NAMED_ROLE = /- (button|link|tab|radio|checkbox|menuitem|switch|columnheader) "([^"]*)"/;

/** Control names in an aria snapshot that contain a decorative symbol, and unnamed images. */
function treeProblems(snapshot: string): string[] {
  const problems: string[] = [];
  for (const line of snapshot.split("\n")) {
    if (/^\s*- img$/.test(line)) problems.push("unnamed image");
    const name = NAMED_ROLE.exec(line)?.[2] ?? "";
    const symbols = [...name.matchAll(/[\p{So}\p{Sm}]/gu)].map((m) => m[0]);
    if (symbols.some((s) => !MEANINGFUL.has(s))) problems.push(`symbol in name: ${line.trim()}`);
  }
  return problems;
}

async function openPanel(page: Page, app: AppPage, panelId: string): Promise<boolean> {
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

test.describe("Screen reader structure", () => {
  test("landmarks, skip link, heading and title name the workspace", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Workspace navigation" })).toBeVisible();
    const main = page.getByRole("main", { name: "Trading workspace" });
    await expect(main).toBeVisible();
    await expect(main.getByRole("heading", { level: 1, name: "Trading workspace" })).toBeVisible();
    await expect(page).toHaveTitle(/^Trading workspace, /);

    await page.locator("body").focus();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to workspace" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();

    await page.getByRole("button", { name: "Switch to workspace: Analysis" }).click();
    await expect(page.getByRole("main", { name: "Analysis workspace" })).toBeVisible();
    await expect(page).toHaveTitle(/^Analysis workspace, /);
  });

  test("each shown panel is a region headed by its tab name", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    const current = page.locator('[data-testid="tab-select"][aria-current="true"]');
    const names = (await current.allTextContents()).map((n) => n.trim());
    expect(names.length).toBeGreaterThan(1);
    for (const name of names) {
      const region = page.getByRole("region", { name, exact: true });
      await expect(region).toBeVisible();
      await expect(region.getByRole("heading", { level: 2, name, exact: true })).toHaveCount(1);
    }
  });

  test("layout internals stay out of the tree", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    const tree = await page.locator("body").ariaSnapshot();
    expect(tree).not.toContain("FindBorderBarSize");
    const tab = page.locator('[data-testid="tab-select"]').first();
    const name = ((await tab.textContent()) ?? "").trim();
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Close selected panel" }).first()).toBeVisible();
  });

  test("admin: no panel names a control with a symbol or shows an unnamed image", async ({
    page,
  }) => {
    test.setTimeout(10 * 60_000);
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    const failures: string[] = [];
    for (const id of ALL_PANEL_IDS.filter((p) => !ADMIN_EXCLUDED.has(p))) {
      if (!(await openPanel(page, app, id))) continue;
      const problems = treeProblems(await page.getByRole("main").ariaSnapshot());
      if (problems.length > 0) failures.push(`${id}:\n  ${[...new Set(problems)].join("\n  ")}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("Error identification (3.3.1)", () => {
  test("a quantity over the limit marks the field invalid and links the message", async ({
    page,
  }) => {
    const app = new AppPage(page);
    await app.goto({ user: { id: "t1", name: "Trader", role: "trader", avatar_emoji: "T" } });
    await app.waitForDashboard();
    app.gateway.sendAuthIdentity({ limits: { ...DEFAULT_LIMITS, max_order_qty: 50 } });
    app.gateway.sendMarketUpdate({ AAPL: 190 });
    await page.waitForTimeout(400);

    const ticket = await app.getOrderTicket();
    await ticket.fillOrder({ quantity: 100, limitPrice: 190 });
    const qty = page.getByTestId("qty-input");
    await expect(qty).toHaveAttribute("aria-invalid", "true");
    await expect(qty).toHaveAccessibleDescription(/exceeds your limit/i);
  });
});
