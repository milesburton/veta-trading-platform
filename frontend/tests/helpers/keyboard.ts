import type { Page } from "@playwright/test";
import type { A11yViolation } from "./a11y.ts";

/**
 * Clickable elements the keyboard cannot reach (WCAG 2.1.1). Clickable means
 * a React onClick/onDoubleClick/onMouseDown handler on the node, or the
 * outermost element of a pointer-cursor area (cursor is inherited). It is
 * reachable if it is focusable, contains a focusable element or sits inside
 * one. Excluded: modal backdrops (role="presentation"; Escape closes them),
 * disabled controls, column resize handles (dragging phase of #1632) and
 * the Recharts wrapper, which always carries tooltip mouse handlers (chart
 * alternatives are the colour-and-charts phase).
 */
export async function mouseOnlyTargets(page: Page): Promise<A11yViolation[]> {
  const targets = await page.evaluate(() => {
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    const isPointer = (el: Element | null) => !!el && getComputedStyle(el).cursor === "pointer";
    const reactProps = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      return (key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : {}) ?? {};
    };
    const hasHandler = (el: Element) => {
      const p = reactProps(el);
      return !!(p.onClick || p.onDoubleClick || p.onMouseDown);
    };
    const excluded = (el: Element) =>
      el.matches('[role="presentation"], .resize-handle, :disabled, .recharts-wrapper');
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const reachable = (el: Element) =>
      el.matches(FOCUSABLE) ||
      el.matches("label") ||
      !!el.querySelector(FOCUSABLE) ||
      !!el.parentElement?.closest(FOCUSABLE);
    const describe = (el: Element) => {
      const id = el.getAttribute("data-testid");
      const cls = (el.getAttribute("class") ?? "").split(/\s+/).slice(0, 3).join(".");
      return `${el.tagName.toLowerCase()}${id ? `[data-testid="${id}"]` : cls ? `.${cls}` : ""} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    };
    return [...document.querySelectorAll("body *")]
      .filter((el) => hasHandler(el) || (isPointer(el) && !isPointer(el.parentElement)))
      .filter((el) => visible(el) && !excluded(el) && !reachable(el))
      .map(describe);
  });
  if (targets.length === 0) return [];
  return [
    {
      id: "mouse-only-target",
      impact: "serious",
      help: "Clickable element cannot be reached with the keyboard (WCAG 2.1.1)",
      nodeCount: targets.length,
      targets: targets.slice(0, 5),
    },
  ];
}

type FocusStep = { selector: string; visible: boolean; onScreen: boolean };

/** Styles that show focus. A change in any of them between blurred and focused counts. */
async function focusStep(page: Page): Promise<FocusStep | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const snap = () => {
      const s = getComputedStyle(el);
      return [
        s.outlineStyle,
        s.outlineWidth,
        s.outlineColor,
        s.boxShadow,
        s.borderColor,
        s.backgroundColor,
        s.textDecorationLine,
      ].join("|");
    };
    const outlined = () => {
      const s = getComputedStyle(el);
      return s.outlineStyle !== "none" && s.outlineWidth !== "0px";
    };
    const onScreen = () => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    };
    const describe = () => {
      const id = el.getAttribute("data-testid");
      const label = el.getAttribute("aria-label") ?? (el.textContent ?? "").trim().slice(0, 30);
      return `${el.tagName.toLowerCase()}${id ? `[data-testid="${id}"]` : ""} "${label}"`;
    };
    const focused = snap();
    const step = { selector: describe(), visible: outlined(), onScreen: onScreen() };
    el.blur();
    const changed = focused !== snap();
    el.focus();
    return { ...step, visible: step.visible || changed };
  });
}

/**
 * Tabs through the page up to maxSteps times. Reports controls with no
 * visible focus indicator (WCAG 2.4.7), focus landing off screen (2.4.3)
 * and a keyboard trap, when focus stops moving (WCAG 2.1.2).
 */
export async function focusWalk(page: Page, maxSteps: number): Promise<A11yViolation[]> {
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  const invisible: string[] = [];
  const offScreen: string[] = [];
  const seen: string[] = [];
  for (let i = 0; i < maxSteps; i++) {
    await page.keyboard.press("Tab");
    const step = await focusStep(page);
    seen.push(step?.selector ?? "(no element focused)");
    if (!step) continue;
    if (!step.visible) invisible.push(step.selector);
    if (!step.onScreen) offScreen.push(step.selector);
  }
  return [
    ...violation("focus-not-visible", "No visible focus indicator (WCAG 2.4.7)", [
      ...new Set(invisible),
    ]),
    ...violation("focus-off-screen", "Focus moved to an element off screen (WCAG 2.4.3)", [
      ...new Set(offScreen),
    ]),
    ...violation("keyboard-trap", "Focus stopped moving (WCAG 2.1.2)", trapped(seen)),
    ...violation(
      "focus-walk-too-short",
      `Tab reached fewer than ${MIN_DISTINCT} controls`,
      tooFew(seen)
    ),
  ];
}

const MIN_DISTINCT = 20;

/** Guards the walk itself: a workspace always has more controls than this. */
function tooFew(seen: string[]): string[] {
  const distinct = new Set(seen).size;
  return distinct < MIN_DISTINCT ? [`${distinct} distinct`] : [];
}

/**
 * Where focus got stuck: any element (or no element) that held focus for
 * 5 Tab presses in a row. Catches a key handler swallowing Tab as well as
 * a focus loop of one.
 */
function trapped(seen: string[]): string[] {
  const stuck = seen.filter((sel, i) => i >= 4 && seen.slice(i - 4, i).every((p) => p === sel));
  return [...new Set(stuck)];
}

function violation(id: string, help: string, targets: string[]): A11yViolation[] {
  if (targets.length === 0) return [];
  return [{ id, impact: "serious", help, nodeCount: targets.length, targets: targets.slice(0, 8) }];
}
