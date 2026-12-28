/**
 * WCAG 2.2 AA gate (covers the 2.1 AA commitment). Opens every panel from
 * PANEL_IDS for the persona that can see it and runs axe with the WCAG A/AA
 * tags against the whole page, plus a check that every clickable element is
 * keyboard reachable. A focus walk on each persona's default workspace
 * checks for visible focus and keyboard traps. The other three themes
 * re-run text contrast on every panel. Any violation fails.
 *
 * Panels admin cannot open are covered by the trader, sales and
 * external-client runs. See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import {
  type A11yViolation,
  contrastViolations,
  formatViolations,
  THEMES,
  useTheme,
  wcagViolations,
} from "./helpers/a11y.ts";
import {
  EXTERNAL_CLIENT_LIMITS,
  EXTERNAL_CLIENT_USER,
  SALES_LIMITS,
  SALES_USER,
} from "./helpers/GatewayMock.ts";
import { focusWalk, mouseOnlyTargets } from "./helpers/keyboard.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";
import { ALL_PANEL_IDS } from "./helpers/panelIds.ts";

type Persona = {
  label: string;
  goto: (app: AppPage) => Promise<unknown>;
  reapplyAuth: (app: AppPage) => void;
  panels: readonly string[];
};

const ADMIN_EXCLUDED = new Set(["order-ticket", "basket-order", "sales-workbench", "client-rfq"]);

const PERSONAS: Persona[] = [
  {
    label: "admin",
    goto: (app) => app.gotoAsAdmin(),
    reapplyAuth: () => {},
    panels: ALL_PANEL_IDS.filter((id) => !ADMIN_EXCLUDED.has(id)),
  },
  {
    label: "trader",
    goto: (app) => app.gotoAsTrader(),
    reapplyAuth: (app) => app.gateway.sendAuthIdentity({}),
    panels: ["order-ticket", "basket-order"],
  },
  {
    label: "sales",
    goto: (app) => app.gotoAsSales(),
    reapplyAuth: (app) => app.gateway.sendAuthIdentity({ user: SALES_USER, limits: SALES_LIMITS }),
    panels: ["sales-workbench"],
  },
  {
    label: "external-client",
    goto: (app) => app.gotoAsExternalClient(),
    reapplyAuth: (app) =>
      app.gateway.sendAuthIdentity({ user: EXTERNAL_CLIENT_USER, limits: EXTERNAL_CLIENT_LIMITS }),
    panels: ["client-rfq"],
  },
];

async function openPanel(page: Page, panelId: string): Promise<boolean> {
  await page.getByTestId("component-picker").locator("button").first().click({ timeout: 5_000 });
  const addBtn = page.getByTestId(`add-panel-${panelId}`);
  const usable = (await addBtn.isVisible().catch(() => false)) && (await addBtn.isEnabled());
  if (usable) await addBtn.click({ timeout: 5_000 });
  else await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  return usable;
}

async function freshPanel(app: AppPage, page: Page, persona: Persona, panelId: string) {
  await page.reload();
  await app.waitForDashboard().catch(() => {});
  persona.reapplyAuth(app);
  await page.waitForTimeout(300);
  await openPanel(page, panelId);
}

async function scanPanel(app: AppPage, page: Page, persona: Persona, panelId: string) {
  await freshPanel(app, page, persona, panelId);
  return [...(await wcagViolations(page)), ...(await mouseOnlyTargets(page))];
}

const FOCUS_WALK_STEPS = 120;

// The full gate above runs in the default dark theme. Text contrast depends
// on the theme, so the other three re-check it on every panel.
const OTHER_THEMES = THEMES.filter((t) => t !== "dark");

test.describe("WCAG 2.2 AA (merge-gating)", () => {
  for (const persona of PERSONAS) {
    test(`${persona.label}: every panel passes axe WCAG A/AA`, async ({ page }) => {
      test.setTimeout(20 * 60_000);
      const app = new AppPage(page);
      await persona.goto(app);
      const failures: string[] = [];
      for (const panelId of persona.panels) {
        const violations: A11yViolation[] = await scanPanel(app, page, persona, panelId);
        if (violations.length > 0) failures.push(formatViolations(panelId, violations));
      }
      expect(failures, failures.join("\n\n")).toEqual([]);
    });

    test(`${persona.label}: keyboard focus is visible and never trapped`, async ({ page }) => {
      test.setTimeout(5 * 60_000);
      const app = new AppPage(page);
      await persona.goto(app);
      await page.waitForTimeout(800);
      const violations = await focusWalk(page, FOCUS_WALK_STEPS);
      expect(violations, formatViolations("default workspace", violations)).toEqual([]);
    });
  }

  for (const theme of OTHER_THEMES) {
    for (const persona of PERSONAS) {
      test(`${persona.label}, ${theme} theme: every panel meets text contrast`, async ({
        page,
      }) => {
        test.setTimeout(20 * 60_000);
        await useTheme(page, theme);
        const app = new AppPage(page);
        await persona.goto(app);
        const failures: string[] = [];
        for (const panelId of persona.panels) {
          await freshPanel(app, page, persona, panelId);
          const violations = await contrastViolations(page);
          if (violations.length > 0) failures.push(formatViolations(panelId, violations));
        }
        expect(failures, failures.join("\n\n")).toEqual([]);
      });
    }
  }
});
