/**
 * WCAG 2.1 AA reflow and text checks: 1.4.10 Reflow (320 CSS px wide, and
 * 256 px tall), 1.4.4 Resize text (200% zoom of a 1280x800 screen), 1.4.12
 * Text spacing, 1.4.13 Content on hover or focus and 1.3.5 Input purpose.
 * See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import { GatewayMock } from "./helpers/GatewayMock.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";
import { ALL_PANEL_IDS } from "./helpers/panelIds.ts";

const VIEWPORTS = [
  { label: "320 wide (1.4.10)", width: 320, height: 640 },
  { label: "320x256 (1.4.10)", width: 320, height: 256 },
  { label: "200% zoom of 1280x800 (1.4.4)", width: 640, height: 400 },
] as const;

const TEXT_SPACING = `* { line-height: 1.5 !important; letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }`;

const ADMIN_EXCLUDED = new Set(["order-ticket", "basket-order", "sales-workbench", "client-rfq"]);

/** Elements whose right edge passes the viewport, outside scrollable panel content. */
function offscreen(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const scrolls = (el: Element) => {
      const ox = getComputedStyle(el).overflowX;
      return ox === "auto" || ox === "scroll";
    };
    const insideScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (scrolls(p)) return true;
      return false;
    };
    return [...document.querySelectorAll("body *")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > vw + 1 && !insideScroller(el);
      })
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
  });
}

/** Text clipped by a box that does not scroll, keyed so before and after compare. */
function clippedText(page: Page) {
  return page.evaluate(() => {
    const clips = (value: string) => value === "hidden" || value === "clip";
    const hasText = (el: HTMLElement) => Boolean(el.textContent?.trim()) && el.children.length <= 3;
    const shown = (cs: CSSStyleDeclaration) => cs.display !== "none" && cs.visibility !== "hidden";
    const clipped = (el: HTMLElement, cs: CSSStyleDeclaration) =>
      (clips(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) ||
      (clips(cs.overflowY) && el.scrollHeight > el.clientHeight + 1);
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => hasText(el) && shown(getComputedStyle(el)))
      .filter((el) => clipped(el, getComputedStyle(el)))
      .map((el) => `${el.tagName}.${el.className}|${el.textContent?.trim().slice(0, 40)}`);
  });
}

/** The sign-in page with the password form open: healthy services, no session. */
async function gotoLogin(page: Page) {
  await GatewayMock.attach(page, {});
  await page.route("**/api/user-service/sessions/me", (route) =>
    route.fulfill({ status: 401, body: "" })
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a username and password" }).click();
  await expect(page.getByTestId("password-sign-in-form")).toBeVisible();
}

async function openPanel(page: Page, app: AppPage, panelId: string) {
  await page.reload();
  await app.waitForDashboard().catch(() => {});
  await page.getByTestId("component-picker").locator("button").first().click({ timeout: 5_000 });
  const add = page.getByTestId(`add-panel-${panelId}`);
  const usable = (await add.isVisible().catch(() => false)) && (await add.isEnabled());
  if (usable) await add.click({ timeout: 5_000 });
  else await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
}

test.describe("Reflow (1.4.10, 1.4.4)", () => {
  for (const vp of VIEWPORTS) {
    test.describe(vp.label, () => {
      test.use({ viewport: { width: vp.width, height: vp.height } });

      test("login page needs no horizontal scrolling", async ({ page }) => {
        await gotoLogin(page);
        await expect.poll(() => offscreen(page)).toEqual([]);
      });

      for (const persona of ["Admin", "Trader"] as const) {
        test(`${persona}: dashboard is one column of tabs with nothing off-screen`, async ({
          page,
        }) => {
          const app = new AppPage(page);
          await (persona === "Admin" ? app.gotoAsAdmin() : app.gotoAsTrader());
          await expect(page.getByTestId("narrow-layout")).toBeVisible();
          await expect.poll(() => offscreen(page)).toEqual([]);
          const scroll = await page.evaluate(() => ({
            page: document.documentElement.scrollWidth,
            view: document.documentElement.clientWidth,
          }));
          expect(scroll.page).toBeLessThanOrEqual(scroll.view);
        });
      }
    });
  }

  test.describe("narrow controls", () => {
    test.use({ viewport: { width: 320, height: 640 } });

    test("tabs switch panels and the header controls stay reachable", async ({ page }) => {
      const app = new AppPage(page);
      await app.gotoAsAdmin();
      const tabs = page.locator(".narrow-layout .flexlayout__tab_button");
      expect(await tabs.count()).toBeGreaterThan(1);
      const second = tabs.nth(1);
      await second.click();
      await expect(second).toHaveClass(/flexlayout__tab_button--selected/);
      await expect(page.locator(".narrow-layout [data-testid='arrange-panel-btn']")).toHaveCount(0);

      const killSwitch = page.getByTestId("kill-switch-btn");
      await expect(killSwitch).toBeInViewport();
      await killSwitch.click();
      const dialog = page.getByTestId("kill-switch-dialog");
      await expect(dialog).toBeVisible();
      const box = await dialog.boundingBox();
      expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 320).toBe(true);
    });
  });
});

test.describe("Text spacing (1.4.12)", () => {
  test("admin: no panel clips text with WCAG text spacing applied", async ({ page }) => {
    test.setTimeout(15 * 60_000);
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    const failures: string[] = [];
    for (const id of ALL_PANEL_IDS.filter((p) => !ADMIN_EXCLUDED.has(p))) {
      await openPanel(page, app, id);
      const before = new Set(await clippedText(page));
      const tag = await page.addStyleTag({ content: TEXT_SPACING });
      await page.waitForTimeout(150);
      const after = await clippedText(page);
      await tag.evaluate((el) => el.remove());
      const fresh = after.filter((k) => !before.has(k));
      if (fresh.length > 0) failures.push(`${id}:\n  ${fresh.join("\n  ")}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("Content on hover or focus (1.4.13)", () => {
  test("heatmap card can be hovered, stays, and Escape dismisses it", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    const cell = page.locator("[data-testid^='heatmap-cell-']").first();
    await cell.hover();
    const card = page.getByTestId("heatmap-hover-card").locator("> div");
    await expect(card).toBeVisible();

    await card.hover();
    await page.waitForTimeout(400);
    await expect(card).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  });

  test("heatmap card also shows on keyboard focus", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    await page.locator("[data-testid^='heatmap-cell-']").first().focus();
    await expect(page.getByTestId("heatmap-hover-card").locator("> div")).toBeVisible();
  });
});

test.describe("Input purpose (1.3.5)", () => {
  test("sign-in fields name their purpose", async ({ page }) => {
    await gotoLogin(page);
    await expect(page.locator("input[autocomplete='username']")).toHaveCount(1);
    await expect(page.locator("input[type='password']")).toHaveAttribute(
      "autocomplete",
      "current-password"
    );
  });
});
