/**
 * Every drag gesture has a click-only equivalent (WCAG 2.5.7): moving and
 * resizing panels, resizing and reordering grid columns, and panning or
 * zooming the price chart. These flows use single clicks only.
 * See docs: development/testing/accessibility.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AppPage } from "./helpers/pages/AppPage.ts";

function selectedTab(page: Page, name: string): Locator {
  return page
    .locator(".flexlayout__tabset_tabbar_inner")
    .locator('[data-testid="tab-select"][aria-pressed="true"]', { hasText: name })
    .first();
}

async function leftEdge(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no box");
  return box.x;
}

function readoutPercent(text: string | null, axis: "Width" | "height"): number {
  const match = new RegExp(`${axis} (\\d+)%`).exec(text ?? "");
  if (!match) throw new Error(`no ${axis} in "${text}"`);
  return Number(match[1]);
}

function candleHistory(): string {
  const minute = 60_000;
  const start = Math.floor(Date.now() / minute) * minute - 60 * minute;
  const bars = Array.from({ length: 60 }, (_, i) => {
    const open = 400 + Math.sin(i / 5) * 4;
    return { time: start + i * minute, open, high: open + 1, low: open - 1, close: open + 0.5 };
  });
  return JSON.stringify(bars);
}

test.describe("docking layout without dragging", () => {
  test("moves and resizes a panel from the arrange dialog", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();

    await page.getByTestId("arrange-panel-btn").first().click();
    const dialog = page.getByTestId("arrange-panel-dialog");
    await expect(dialog).toBeVisible();
    const title = (await dialog.locator("#arrange-panel-title").textContent()) ?? "";
    const name = title.replace(/^Arrange “|”$/g, "");

    await dialog.getByTestId("arrange-dock-left").click();
    const tab = selectedTab(page, name);
    const layoutLeft = await leftEdge(page.locator(".flexlayout__layout"));
    expect(await leftEdge(tab)).toBeLessThan(layoutLeft + 40);

    await dialog.getByTestId("arrange-dock-right").click();
    const layoutBox = await page.locator(".flexlayout__layout").boundingBox();
    expect(await leftEdge(selectedTab(page, name))).toBeGreaterThan(
      (layoutBox?.x ?? 0) + (layoutBox?.width ?? 0) / 2
    );

    const readout = dialog.getByTestId("arrange-size-readout");
    const before = readoutPercent(await readout.textContent(), "Width");
    await dialog.getByTestId("arrange-wider").click();
    await expect
      .poll(async () => readoutPercent(await readout.textContent(), "Width"))
      .toBeGreaterThan(before);

    await dialog.getByTestId("arrange-done").click();
    await expect(dialog).toBeHidden();
  });
});

test.describe("grid columns without dragging", () => {
  test("resizes and reorders blotter columns from the column list", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    app.gateway.injectOrder({
      asset: "AAPL",
      side: "BUY",
      quantity: 100,
      strategy: "LIMIT",
      limitPrice: 190,
    });

    const headers = page.getByTestId("orders-table").locator("thead th");
    const firstCol = headers.nth(1);
    const label = ((await firstCol.textContent()) ?? "").replace(/[↕↑↓]/g, "").trim();
    const setWidth = () =>
      firstCol.evaluate((th) => Number.parseFloat((th as HTMLElement).style.width));
    const widthBefore = await setWidth();

    const blotter = page
      .getByTestId("orders-table")
      .locator("xpath=ancestor::*[.//*[@data-testid='column-settings-btn']][1]");
    await blotter.getByTestId("column-settings-btn").click();
    const dialog = page.getByTestId("column-settings-dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: `Wider: ${label}`, exact: true }).click();
    await expect.poll(setWidth).toBe(widthBefore + 20);

    await dialog.getByRole("button", { name: `Move ${label} right`, exact: true }).click();
    await expect(headers.nth(2)).toContainText(label);

    await dialog.getByTestId("column-settings-done").click();
    await expect(dialog).toBeHidden();
  });
});

test.describe("price chart without dragging", () => {
  test("pans and zooms the chart with buttons", async ({ page }) => {
    const app = new AppPage(page);
    await app.gotoAsTrader();
    // The mock serves no history; give the next symbol shown some so the chart draws.
    await page.route("/api/gateway/candles**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: candleHistory() })
    );
    await page.getByTestId("asset-row-MSFT").click();
    const chart = page.getByTestId("candlestick-chart-panel").first();
    await expect(chart).toBeVisible();
    const canvas = chart.getByTestId("chart-container");
    await page.waitForTimeout(300);
    for (const id of ["chart-zoom-in", "chart-pan-earlier", "chart-pan-later", "chart-zoom-out"]) {
      const before = await canvas.screenshot();
      await chart.getByTestId(id).click();
      await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
    }
    await chart.getByTestId("chart-fit").click();
  });
});
