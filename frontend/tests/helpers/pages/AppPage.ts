import type { ElementHandle, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import type { TradingLimits } from "../authFixtures.ts";
import type { AssetDef, AuthUser } from "../GatewayMock.ts";
import {
  ALGO_TRADER,
  ALGO_TRADER_LIMITS,
  ANALYST_LIMITS,
  DEFAULT_ADMIN,
  DEFAULT_TRADER,
  EXTERNAL_CLIENT_LIMITS,
  EXTERNAL_CLIENT_USER,
  FI_TRADER,
  FI_TRADER_LIMITS,
  GatewayMock,
  RESEARCH_ANALYST,
  SALES_LIMITS,
  SALES_USER,
} from "../GatewayMock.ts";
import { MarketLadderPage } from "./MarketLadderPage.ts";
import { OrderBlotterPage } from "./OrderBlotterPage.ts";
import { OrderTicketPage } from "./OrderTicketPage.ts";

export class AppPage {
  readonly page: Page;
  gateway!: GatewayMock;

  constructor(page: Page) {
    this.page = page;
  }

  async goto(
    opts: {
      user?: AuthUser;
      limits?: TradingLimits;
      assets?: AssetDef[];
      url?: string;
      sessionExpiresInMs?: number;
    } = {}
  ): Promise<this> {
    this.gateway = await GatewayMock.attach(this.page, opts);
    await this.page.addInitScript(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("dashboard-layout") || key.startsWith("veta-layout")) {
          localStorage.removeItem(key);
        }
      }
    });
    await this.page.goto(opts.url ?? "/");
    return this;
  }

  async gotoAsTrader(assets?: AssetDef[]): Promise<this> {
    await this.goto({ user: DEFAULT_TRADER, assets });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({ user: DEFAULT_TRADER });
    return this;
  }

  async gotoAsAdmin(): Promise<this> {
    await this.goto({ user: DEFAULT_ADMIN });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({ user: DEFAULT_ADMIN });
    return this;
  }

  async gotoAsAlgoTrader(assets?: AssetDef[]): Promise<this> {
    await this.goto({ user: ALGO_TRADER, limits: ALGO_TRADER_LIMITS, assets });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({
      user: ALGO_TRADER,
      limits: ALGO_TRADER_LIMITS,
    });
    return this;
  }

  async gotoAsFiTrader(assets?: AssetDef[], workspace?: string): Promise<this> {
    const url = workspace ? `/?ws=${workspace}` : "/";
    await this.goto({ user: FI_TRADER, limits: FI_TRADER_LIMITS, assets, url });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({
      user: FI_TRADER,
      limits: FI_TRADER_LIMITS,
    });
    await this.waitForAuthIdentity(FI_TRADER.name);
    return this;
  }

  async gotoAsAnalyst(assets?: AssetDef[]): Promise<this> {
    await this.goto({ user: RESEARCH_ANALYST, assets });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({
      user: RESEARCH_ANALYST,
      limits: ANALYST_LIMITS,
    });
    return this;
  }

  async gotoAsSales(assets?: AssetDef[]): Promise<this> {
    await this.goto({ user: SALES_USER, assets });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({
      user: SALES_USER,
      limits: SALES_LIMITS,
    });
    return this;
  }

  async gotoAsExternalClient(assets?: AssetDef[]): Promise<this> {
    await this.goto({ user: EXTERNAL_CLIENT_USER, assets });
    await this.waitForDashboard();
    this.gateway.sendAuthIdentity({
      user: EXTERNAL_CLIENT_USER,
      limits: EXTERNAL_CLIENT_LIMITS,
    });
    return this;
  }

  async waitForDashboard() {
    await this.waitForAppReady();
    await this.page
      .locator(".flexlayout__tab_button, .flexlayout__tab_button_stretch")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
  }

  async waitForAppReady() {
    await this.page.waitForLoadState("domcontentloaded");
    await this.page.getByTestId("workspace-toolbar").waitFor({
      state: "visible",
      timeout: 20_000,
    });
    await this.waitForOverlayGone().catch(() => {});
  }

  async waitForOverlayGone() {
    await this.page.waitForSelector('[data-testid="startup-overlay"]', {
      state: "detached",
      timeout: 15_000,
    });
  }

  async waitForAuthIdentity(userName: string) {
    await this.page
      .getByTestId("user-menu-btn")
      .getByText(userName)
      .waitFor({ state: "visible", timeout: 8_000 });
  }

  async waitForLivePrices(opts: { timeoutMs?: number } = {}) {
    await this.page.waitForFunction(
      () => {
        const rows = Array.from(document.querySelectorAll('[data-testid^="asset-row-"]'));
        return rows.some((row) => /\d+\.\d+/.test((row.textContent ?? "").trim()));
      },
      undefined,
      { timeout: opts.timeoutMs ?? 5_000 }
    );
  }

  async waitForLoginPage() {
    await expect(this.page.getByRole("heading", { name: /^sign in$/i })).toBeVisible({
      timeout: 8_000,
    });
  }

  async panelByTitle(tabTitle: string | RegExp): Promise<ReturnType<Page["locator"]>> {
    const btn = this.page
      .locator(".flexlayout__tab_button, .flexlayout__tab_button_stretch", { hasText: tabTitle })
      .first();
    const visible = await btn.isVisible().catch(() => false);

    const clickTab = async () => {
      await this.waitForOverlayGone().catch(() => {});
      try {
        await btn.click({ timeout: 5_000 });
      } catch {
        await this.page.waitForTimeout(150);
        await btn.click({ timeout: 5_000, force: true });
      }
    };

    const PERMISSION_PLACEHOLDER = "You do not have permission to view this panel.";

    const hasPlaceholder = (handle: ElementHandle<Element>) =>
      handle.evaluate((el, text) => el.innerText.includes(text), PERMISSION_PLACEHOLDER);

    const waitForPanelReady = async (panel: ReturnType<Page["locator"]>) => {
      // Waits for the permission placeholder to be absent AND stay absent
      // across a settle window, since a single point-in-time check can pass
      // before a later auth re-render injects the placeholder.
      const handle = await panel.elementHandle({ timeout: 5_000 }).catch(() => null);
      if (!handle) return;
      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        await this.page
          .waitForFunction(
            ([el, text]) => !(el as Element).innerText.includes(text as string),
            [handle, PERMISSION_PLACEHOLDER] as const,
            { timeout: Math.max(deadline - Date.now(), 0) }
          )
          .catch(() => {});
        await this.page.waitForTimeout(300);
        const stillReady = await hasPlaceholder(handle)
          .then((present) => !present)
          .catch(() => true);
        if (stillReady) return;
      }
    };

    if (visible) {
      await clickTab();
      await this.page.waitForTimeout(100);
      const btnPath = await btn.getAttribute("data-layout-path");
      if (btnPath) {
        const contentPath = btnPath.replace(/tb(\d+)$/, "t$1");
        const panel = this.page.locator(`.flexlayout__tab[data-layout-path="${contentPath}"]`);
        await waitForPanelReady(panel);
        return panel;
      }
    }

    const overflowBtn = this.page.locator(".flexlayout__tab_button_overflow");
    for (const overflow of await overflowBtn.all()) {
      if (!(await overflow.isVisible())) continue;
      await overflow.click();
      await this.page.waitForTimeout(200);
      const menuItem = this.page
        .locator(".flexlayout__popup_menu_item", { hasText: tabTitle })
        .first();
      if (await menuItem.isVisible().catch(() => false)) {
        await menuItem.click();
        await this.page.waitForTimeout(200);
        const activatedBtn = this.page
          .locator(".flexlayout__tab_button", { hasText: tabTitle })
          .first();
        await activatedBtn.waitFor({ state: "attached", timeout: 5_000 });
        const btnPath = await activatedBtn.getAttribute("data-layout-path");
        if (btnPath) {
          const contentPath = btnPath.replace(/tb(\d+)$/, "t$1");
          const panel = this.page.locator(`.flexlayout__tab[data-layout-path="${contentPath}"]`);
          await waitForPanelReady(panel);
          return panel;
        }
      }
      await this.page.keyboard.press("Escape");
    }

    await btn.waitFor({ state: "attached", timeout: 10_000 });
    await clickTab();
    await this.page.waitForTimeout(100);
    const btnPath = await btn.getAttribute("data-layout-path");
    if (!btnPath) throw new Error(`No tab button found with title matching ${tabTitle}`);
    const contentPath = btnPath.replace(/tb(\d+)$/, "t$1");
    const panel = this.page.locator(`.flexlayout__tab[data-layout-path="${contentPath}"]`);
    await waitForPanelReady(panel);
    return panel;
  }

  async getMarketLadder(): Promise<MarketLadderPage> {
    return new MarketLadderPage(await this.panelByTitle(/Market Ladder/i));
  }

  async getOrderTicket(): Promise<OrderTicketPage> {
    const existing = this.page
      .locator(".flexlayout__tab_button", { hasText: /(place trades)/i })
      .first();
    if (!(await existing.isVisible().catch(() => false))) {
      await this.page
        .getByTestId("component-picker")
        .getByRole("button", { name: /Add Panel/i })
        .click();
      await this.page.getByTestId("add-panel-order-ticket").click();
      await this.page.waitForTimeout(200);
    }
    const panel = await this.panelByTitle(/(place trades)/i);
    return new OrderTicketPage(panel, this.page);
  }

  async getOrderBlotter(): Promise<OrderBlotterPage> {
    return new OrderBlotterPage(await this.panelByTitle(/Orders.*active/i));
  }

  async expectUserVisible(name: string) {
    await expect(this.page.getByText(name, { exact: false })).toBeVisible({
      timeout: 5_000,
    });
  }

  async expectLoginPage() {
    await this.waitForLoginPage();
  }
}
