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

export async function wcagViolations(page: Page): Promise<A11yViolation[]> {
  const result = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze();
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
