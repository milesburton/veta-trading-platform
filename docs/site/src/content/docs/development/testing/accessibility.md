---
title: Accessibility (WCAG 2.2 AA)
description: Required Playwright gate that opens every panel and fails on any WCAG 2.2 AA violation found by axe-core.
---

VETA targets **WCAG 2.2 level AA**. 2.2 AA includes every 2.1 AA success criterion, so meeting it also meets the 2.1 AA commitment. Epic [#1632](https://github.com/milesburton/veta-trading-platform/issues/1632) tracks the full programme.

**File:** [`frontend/tests/accessibility.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/accessibility.spec.ts)
**Run:** `cd frontend && npx playwright test tests/accessibility.spec.ts`
**Where it runs:** the required "Playwright UI tests" shards run it with the rest of the suite.

## What it does

For each persona it signs in to the mocked gateway, then for every panel in `PANEL_IDS` (from `tests/helpers/panelIds.ts`):

1. Reloads to the default layout.
2. Opens the panel from the component picker. If a singleton panel is already open, it closes the picker with Escape.
3. Runs axe-core with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` (`WCAG_AA_TAGS` in `tests/helpers/a11y.ts`).

Any violation fails the test. The failure message lists each panel, rule, impact and the first five nodes with axe's failure summary.

| Persona | Panels |
| --- | --- |
| admin | every panel except the four below |
| trader | `order-ticket`, `basket-order` |
| sales | `sales-workbench` |
| external-client | `client-rfq` |

The [visual anomalies](/veta-trading-platform/development/testing/visual-anomalies/) gate uses the same tags in its per-scenario axe report.

## Fixing common findings

| Rule | Criterion | Usual fix |
| --- | --- | --- |
| `target-size` | 2.5.8 | Give the control a 24×24 px hit area (`w-6 h-6` or `min-w-6 min-h-6`), and `shrink-0` inside flex rows so a narrow panel does not squeeze it. |
| `label`, `select-name` | 1.3.1, 4.1.2 | Associate a `<label htmlFor>`, or add `aria-label` when no visible label fits. |
| `scrollable-region-focusable` | 2.1.1 | Make the scroll container a named `<section>` with `tabIndex` 0 so keyboard users can scroll it. |
| `svg-img-alt` | 1.1.1 | Recharts 2 puts `role="img"` on scatter symbols with no name. Hide the chart with `aria-hidden` and give a text alternative: an `sr-only` summary plus a data table. |

flexlayout-react's own tab toolbar buttons are sized in `src/index.css`. Its stylesheet also removes their focus outline, so the same rule restores a `:focus-visible` ring.

## What automation does not cover

axe finds roughly a third to a half of WCAG failures. The rest need manual review. The remaining phases of #1632 cover them:

- Keyboard operation of every panel and the docking layout.
- Alternatives to dragging (2.5.7).
- Status messages, flashing and timeouts on live data (4.1.3, 2.3.1, 2.2.1).
- Colour use in charts and reflow at 320 px.
- A screen reader pass, and the accessibility statement.
