/**
 * Criteria axe does not check: 1.4.11 form field boundaries (3:1 against the
 * surrounding surface, by border or fill) in every theme, 2.5.3 label in name
 * on every admin panel, and 1.4.3 for heatmap tile text, which is SVG.
 * See docs: development/testing/accessibility.
 */
import { expect, type Page, test } from "@playwright/test";
import { THEMES, useTheme } from "./helpers/a11y.ts";
import { DEFAULT_ASSETS } from "./helpers/authFixtures.ts";
import { DEFAULT_ADMIN } from "./helpers/constants.ts";
import { openFreshPanel } from "./helpers/openPanel.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";
import { ALL_PANEL_IDS } from "./helpers/panelIds.ts";

test.describe.configure({ mode: "parallel" });

const ADMIN_PANELS = ALL_PANEL_IDS.filter(
  (id) => !["order-ticket", "basket-order", "sales-workbench", "client-rfq"].includes(id)
);

/** Form fields whose boundary is under 3:1 by both border and fill. */
function weakFieldBoundaries(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Rgba = { r: number; g: number; b: number; a: number };
    const parse = (c: string): Rgba | null => {
      const parts = /rgba?\(([^)]+)\)/
        .exec(c)?.[1]
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return parts ? { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 } : null;
    };
    const channel = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (c: Rgba) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
    const ratio = (a: Rgba, b: Rgba) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const over = (top: Rgba, under: Rgba): Rgba => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    });
    /** The colour an element's background resolves to, with translucent layers blended. */
    const surface = (el: Element | null): Rgba => {
      const layers: Rgba[] = [];
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0) layers.push(c);
        if (c && c.a >= 1) break;
      }
      const base = layers.at(-1)?.a === 1 ? (layers.pop() as Rgba) : { r: 0, g: 0, b: 0, a: 1 };
      return layers.reverse().reduce((acc, c) => over(c, acc), base);
    };
    const shown = (el: HTMLElement) =>
      el.getClientRects().length > 0 && !el.closest("[aria-hidden='true'],[inert]");
    const fields = document.querySelectorAll<HTMLElement>(
      "input:not([type=hidden]):not([type=range]):not([type=checkbox]):not([type=radio]), select, textarea"
    );
    return [...fields].filter(shown).flatMap((el) => {
      const cs = getComputedStyle(el);
      const outside = surface(el.parentElement);
      const inside = surface(el);
      const border = parse(cs.borderTopColor);
      const hasBorder = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none";
      const byBorder = hasBorder && border ? ratio(over(border, inside), outside) : 0;
      const best = Math.max(byBorder, ratio(inside, outside));
      return best >= 3
        ? []
        : [`${el.tagName.toLowerCase()} ${el.className} (${best.toFixed(2)}:1)`];
    });
  });
}

/** Labelled controls whose name does not contain their visible text. */
function labelNotInName(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const words = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    const controls = document.querySelectorAll<HTMLElement>(
      "button[aria-label], a[aria-label], [role=button][aria-label], [role=radio][aria-label]"
    );
    return [...controls]
      .filter((el) => el.getClientRects().length > 0 && !el.closest("[aria-hidden='true'],[inert]"))
      .filter((el) => {
        const visible = words(el.innerText);
        return visible.length > 1 && !words(el.getAttribute("aria-label") ?? "").includes(visible);
      })
      .map((el) => `"${el.getAttribute("aria-label")}" shows "${el.innerText.trim()}"`);
  });
}

test.describe("Non-text contrast (1.4.11)", () => {
  for (const theme of THEMES) {
    test(`${theme}: every form field boundary reaches 3:1`, async ({ page }) => {
      test.setTimeout(10 * 60_000);
      await useTheme(page, theme);
      const app = new AppPage(page);
      await app.gotoAsAdmin();
      const failures: string[] = [];
      for (const id of ADMIN_PANELS) {
        if (!(await openFreshPanel(page, app, id))) continue;
        const weak = await weakFieldBoundaries(page);
        if (weak.length > 0) failures.push(`${id}:\n  ${[...new Set(weak)].join("\n  ")}`);
      }
      expect(failures, failures.join("\n")).toEqual([]);
    });
  }
});

test.describe("Label in name (2.5.3)", () => {
  test("admin: every labelled control's name contains its visible text", async ({ page }) => {
    test.setTimeout(10 * 60_000);
    const app = new AppPage(page);
    await app.gotoAsAdmin();
    const failures: string[] = [];
    for (const id of ADMIN_PANELS) {
      if (!(await openFreshPanel(page, app, id))) continue;
      const bad = await labelNotInName(page);
      if (bad.length > 0) failures.push(`${id}:\n  ${[...new Set(bad)].join("\n  ")}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

const LIGHT_THEMES: readonly string[] = ["light", "high-contrast"];

test.describe("Heatmap text contrast (1.4.3)", () => {
  for (const theme of THEMES) {
    test(`${theme}: tile text reaches 4.5:1 on every fill band`, async ({ page }) => {
      await useTheme(page, theme);
      // One symbol per fill band: -5% to +5% from the session open.
      const moves = [-5, -3, -1.5, -0.5, -0.1, 0, 0.1, 0.5, 1.5, 3, 5];
      const assets = moves.map((_, i) => ({
        ...DEFAULT_ASSETS[0],
        symbol: `T${i}`,
        name: `Test ${i}`,
        marketCapB: 1000,
      }));
      const app = new AppPage(page);
      await app.goto({ user: DEFAULT_ADMIN, assets });
      await app.waitForDashboard();
      app.gateway.sendAuthIdentity({ user: DEFAULT_ADMIN });
      const open = Object.fromEntries(assets.map((a) => [a.symbol, 100]));
      const prices = Object.fromEntries(
        assets.map((a, i) => [a.symbol, 100 * (1 + moves[i] / 100)])
      );
      await page.getByTestId("component-picker").locator("button").first().click();
      await page.getByTestId("add-panel-market-heatmap").click();
      app.gateway.sendMarketUpdateWithOpen(open, prices);
      await expect(page.locator("[data-testid^='heatmap-cell-T']")).toHaveCount(moves.length);

      const low = await page.evaluate(() => {
        const rgb = (c: string) =>
          (/\d+[ ,]+\d+[ ,]+\d+/.exec(c)?.[0] ?? "0 0 0").split(/[ ,]+/).map(Number);
        const channel = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const lum = ([r, g, b]: number[]) =>
          0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        return [...document.querySelectorAll("[data-testid^='heatmap-cell-']")].flatMap((tile) => {
          const fill = rgb(tile.querySelector("rect")?.getAttribute("fill") ?? "");
          return [...tile.querySelectorAll<SVGTextElement>("text")].flatMap((text) => {
            const [hi, lo] = [lum(fill), lum(rgb(getComputedStyle(text).fill))].sort(
              (a, b) => b - a
            );
            const ratio = (hi + 0.05) / (lo + 0.05);
            return ratio >= 4.5
              ? []
              : [`${tile.getAttribute("data-testid")} ${ratio.toFixed(2)}:1`];
          });
        });
      });
      const tiles = await page.locator("[data-testid^='heatmap-cell-'] text").count();
      expect(tiles).toBeGreaterThan(0);
      expect(low).toEqual([]);
      // The heatmap follows the theme: a light canvas in the light themes, dark otherwise.
      const canvas = await page.locator("svg > rect").first().getAttribute("fill");
      const light = /rgb\((2[0-9]{2}), (2[0-9]{2}), (2[0-9]{2})\)/.test(canvas ?? "");
      expect(light, `canvas ${canvas}`).toBe(LIGHT_THEMES.includes(theme));
    });
  }
});

test("the heatmap repaints when the theme changes", async ({ page }) => {
  const app = new AppPage(page);
  await app.gotoAsAdmin();
  await page.getByTestId("component-picker").locator("button").first().click();
  await page.getByTestId("add-panel-market-heatmap").click();
  const canvas = page.locator("svg > rect").first();
  await expect(canvas).toHaveAttribute("fill", /rgb\(\d{1,2}, /);
  await page.getByRole("button", { name: /change theme/i }).click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(canvas).toHaveAttribute("fill", "rgb(248, 250, 252)");
});

test("the header links to the accessibility statement", async ({ page }) => {
  await new AppPage(page).gotoAsTrader();
  await expect(page.getByTestId("accessibility-link")).toHaveAttribute(
    "href",
    /\/user-guide\/accessibility\/$/
  );
});
