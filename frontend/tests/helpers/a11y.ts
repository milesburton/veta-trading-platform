import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

/**
 * WCAG 2.2 AA rule tags. 2.2 AA is a superset of 2.1 AA, so passing these
 * covers the 2.1 AA commitment too. See docs: development/testing/accessibility.
 */
export const WCAG_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export type A11yViolation = {
  id: string;
  impact: string | null;
  help: string;
  nodeCount: number;
  targets: string[];
};

/** VETA's four themes, as stored in localStorage `veta-theme`. */
export const THEMES = ["dark", "darker", "light", "high-contrast"] as const;
export type Theme = (typeof THEMES)[number];

/** Start the page in a theme: call before the first navigation. */
export async function useTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((t) => localStorage.setItem("veta-theme", t), theme);
}

/**
 * The page glow is a `::before` layer on body and #root. axe cannot see
 * through pseudo-element content, so with it in place every text node is
 * reported "incomplete" and color-contrast checks nothing. The glow is
 * decorative and kept faint enough for AA (index.css), so hide it for scans.
 */
async function hideDecorativeGlow(page: Page): Promise<void> {
  await page.addStyleTag({
    content: "body::before, #root::before, .bg-page-gradient::before { content: none !important; }",
  });
}

type AxeResult = Awaited<ReturnType<AxeBuilder["analyze"]>>;

export async function wcagViolations(page: Page): Promise<A11yViolation[]> {
  await hideDecorativeGlow(page);
  return toViolations(await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze());
}

/** Text contrast only (1.4.3), for the per-theme runs. */
export async function contrastViolations(page: Page): Promise<A11yViolation[]> {
  await hideDecorativeGlow(page);
  return toViolations(await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze());
}

function toViolations(result: AxeResult): A11yViolation[] {
  return result.violations.map((v) => ({
    id: v.id,
    impact: v.impact ?? null,
    help: v.help,
    nodeCount: v.nodes.length,
    targets: v.nodes
      .slice(0, 5)
      .map(
        (n) => `${String(n.target?.[0] ?? "")} — ${(n.failureSummary ?? "").replace(/\s+/g, " ")}`
      ),
  }));
}

export function formatViolations(scenario: string, violations: A11yViolation[]): string {
  const lines = violations.map(
    (v) =>
      `  [${v.impact ?? "?"}] ${v.id} (${v.nodeCount}): ${v.help}\n    ${v.targets.join("\n    ")}`
  );
  return `${scenario}: ${violations.length} accessibility violation(s)\n${lines.join("\n")}`;
}
