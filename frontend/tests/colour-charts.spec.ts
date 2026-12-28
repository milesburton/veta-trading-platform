/**
 * Colour and charts (WCAG 1.1.1, 1.4.1, 1.4.3): chart data is available as a
 * table by keyboard, and the accent colours components hard-code are remapped
 * to AA-safe shades in the light themes. Per-theme contrast on every panel is
 * gated in accessibility.spec.ts. See docs: development/testing/accessibility.
 */
import { expect, test } from "@playwright/test";
import { contrastRatio, type Rgb } from "../src/utils/contrast.ts";
import { THEMES, useTheme } from "./helpers/a11y.ts";
import { candleHistory } from "./helpers/candles.ts";
import { AppPage } from "./helpers/pages/AppPage.ts";

const toRgb = (css: string): Rgb => {
  const [r, g, b] = (css.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  return [r, g, b];
};

test.describe("charts have a data table", () => {
  test("the price chart's candles open as a table from the keyboard", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    await page.route("/api/gateway/candles**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: candleHistory() })
    );
    await page.getByTestId("asset-row-MSFT").click();
    const chart = page.getByTestId("candlestick-chart-panel").first();
    await expect(chart.getByRole("figure", { name: /MSFT 1m candles/ })).toBeVisible();

    const toggle = chart.getByTestId("chart-table-toggle");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    const table = chart.getByRole("table", { name: /MSFT 1m candles, data table/ });
    await expect(table).toBeVisible();
    await expect(table.getByRole("columnheader")).toHaveText([
      "Time (UTC)",
      "Open",
      "High",
      "Low",
      "Close",
      "Volume",
    ]);
    await expect.poll(() => table.getByRole("row").count()).toBeGreaterThan(10);

    await page.keyboard.press("Enter");
    await expect(table).toBeHidden();
    await expect(chart.getByTestId("chart-container")).toBeVisible();
  });
});

// What text-emerald-400 resolves to: dark themes keep the stock shade, light
// themes swap it for emerald-800 so it reads on near-white panels.
const EMERALD_TEXT: Record<(typeof THEMES)[number], string> = {
  dark: "rgb(52, 211, 153)",
  darker: "rgb(52, 211, 153)",
  light: "rgb(6, 95, 70)",
  "high-contrast": "rgb(6, 95, 70)",
};

test.describe("accent colours follow the theme", () => {
  for (const theme of THEMES) {
    test(`${theme}: hard-coded accents resolve to readable shades`, async ({ page }) => {
      await useTheme(page, theme);
      const app = new AppPage(page);
      await app.gotoAsAdmin();
      const colours = await page.evaluate(() => {
        const probe = (cls: string, prop: "color" | "backgroundColor") => {
          const el = document.createElement("span");
          el.className = cls;
          document.querySelector("[data-theme]")?.appendChild(el);
          const c = getComputedStyle(el)[prop];
          el.remove();
          return c;
        };
        return {
          emerald: probe("text-emerald-400", "color"),
          subtle: probe("text-subtle", "color"),
          surface: probe("bg-surface", "backgroundColor"),
        };
      });
      expect(colours.emerald).toBe(EMERALD_TEXT[theme]);
      // The lowest text tier still reads on panel surfaces (1.4.3).
      expect(contrastRatio(toRgb(colours.subtle), toRgb(colours.surface))).toBeGreaterThanOrEqual(
        4.5
      );
    });
  }
});
