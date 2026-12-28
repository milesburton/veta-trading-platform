---
title: Accessibility (WCAG 2.2 AA)
description: Required Playwright gates for WCAG 2.2 AA. Every panel is checked with axe-core and for keyboard reachability, and keyboard-only flows cover the layout and dialogs.
---

VETA targets **WCAG 2.2 level AA**. 2.2 AA includes every 2.1 AA success criterion, so meeting it also meets the 2.1 AA commitment. Epic [#1632](https://github.com/milesburton/veta-trading-platform/issues/1632) tracks the full programme.

**Files:** [`frontend/tests/accessibility.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/accessibility.spec.ts), [`frontend/tests/keyboard.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/keyboard.spec.ts)
**Run:** `cd frontend && npx playwright test tests/accessibility.spec.ts tests/keyboard.spec.ts`
**Where it runs:** the required "Playwright UI tests" shards run it with the rest of the suite.

## What it does

For each persona it signs in to the mocked gateway, then for every panel in `PANEL_IDS` (from `tests/helpers/panelIds.ts`):

1. Reloads to the default layout.
2. Opens the panel from the component picker. If a singleton panel is already open, it closes the picker with Escape.
3. Runs axe-core with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` (`WCAG_AA_TAGS` in `tests/helpers/a11y.ts`).
4. Looks for mouse-only controls (`mouseOnlyTargets` in `tests/helpers/keyboard.ts`, criterion 2.1.1).

Any violation fails the test. The failure message lists each panel, rule, impact and the first five nodes with axe's failure summary.

| Persona | Panels |
| --- | --- |
| admin | every panel except the four below |
| trader | `order-ticket`, `basket-order` |
| sales | `sales-workbench` |
| external-client | `client-rfq` |

### Mouse-only controls

An element counts as clickable if React has an `onClick`, `onDoubleClick` or `onMouseDown` handler on it, or if it is the outermost element showing a pointer cursor. It passes if it is focusable, contains a focusable element, or sits inside one. The check reads React's props from the DOM node, so it finds handlers that the jsx-a11y lint rules miss on `<tr>` and `<td>`. Excluded:

- modal backdrops marked `role="presentation"`, because Escape closes the dialog;
- disabled controls;
- column resize handles (`.resize-handle`), which belong to the dragging phase;
- the Recharts wrapper, which always carries tooltip mouse handlers.

### Focus walk

Each persona's default workspace is also walked with 120 presses of Tab (`focusWalk`). The walk fails if:

- a control shows no visible change when it takes focus (2.4.7); an outline, or a change in box shadow, border, background or underline, counts;
- focus lands on an element off screen (2.4.3);
- focus stays on one element, or on no element, for 5 presses in a row (2.1.2);
- Tab reaches fewer than 20 distinct controls, which means the walk itself is broken.

### Keyboard flows

`keyboard.spec.ts` uses the keyboard only. It adds a panel from the picker, switches tabs, closes a tab, closes the picker with Escape, switches single-key shortcuts off from the shortcut list, and opens the Kill Switch dialog. It also checks that the dialog takes focus, keeps Tab inside, and returns focus to its button on Escape.

### Dragging alternatives

`dragging.spec.ts` uses single clicks only. It docks a panel on the left and right edges and widens it from the arrange dialog. It also resizes and reorders a blotter column from the column list, and checks that each chart button redraws the chart.

### Live data and time limits

`live-data.spec.ts` covers the session warning: it appears with a countdown and takes focus, Stay signed in clears it, no answer signs the user out, and nothing shows while hours remain. It also checks that the Reduce motion toggle and the operating system setting both stop pulsing and flashes while spinners keep turning, and that quick trade feedback reaches the live region without moving focus.

The [visual anomalies](/veta-trading-platform/development/testing/visual-anomalies/) gate uses the same tags in its per-scenario axe report.

## Fixing common findings

| Rule | Criterion | Usual fix |
| --- | --- | --- |
| `target-size` | 2.5.8 | Give the control a 24×24 px hit area (`w-6 h-6` or `min-w-6 min-h-6`), and `shrink-0` inside flex rows so a narrow panel does not squeeze it. |
| `label`, `select-name` | 1.3.1, 4.1.2 | Associate a `<label htmlFor>`, or add `aria-label` when no visible label fits. |
| `scrollable-region-focusable` | 2.1.1 | Make the scroll container a named `<section>` with `tabIndex` 0 so keyboard users can scroll it. |
| `svg-img-alt` | 1.1.1 | Recharts 2 puts `role="img"` on scatter symbols with no name. Hide the chart with `aria-hidden` and give a text alternative: an `sr-only` summary plus a data table. |
| `mouse-only-target` | 2.1.1 | Prefer a real `<button>`. For a clickable table row, spread `keyActivate(action)` from `src/utils/keyActivate.ts` next to `onClick`: it adds `tabIndex` 0 and runs the action on Enter or Space. |
| `focus-off-screen` | 2.4.3 | Something off screen is focusable. Hide it, or mark its container `inert` if it must stay rendered. |
| `focus-not-visible` | 2.4.7 | Do not remove the outline without a replacement. `focus:outline-none` needs a visible `focus:` border, ring or background. |

## Keyboard building blocks

| Piece | Use |
| --- | --- |
| `keyActivate(action)` (`src/utils/keyActivate.ts`) | Enter and Space for a mouse-only element. |
| `ModalFocusScope` (`src/components/ModalFocusScope.tsx`) | The box of a modal dialog. Mount it only while the dialog is open. It focuses the first control, keeps Tab inside, returns focus when it unmounts, and closes on Escape when `onEscape` is given. |
| `useModalFocus(ref, active)` (`src/hooks/useModalFocus.ts`) | The same focus handling for an element that stays mounted, such as a drawer. |
| `useEscapeToClose(signal)` and `useEscapeKey(active, fn)` | Escape for popovers such as the panel picker. |
| `announce(text, urgency)` and `<Announce message>` (`src/components/LiveAnnouncer.tsx`) | Read a status message out without moving focus. |

### Keyboard shortcuts

Global shortcuts live in `src/context/useTradingHotkeys.ts`.

- **Tab is never bound.** It must move focus. An earlier Tab binding for cycling the strategy stopped Tab working anywhere outside form fields (2.1.2). Strategy cycling is now Alt+T.
- **Single-character shortcuts** (F, N, B, S, ?) follow the `singleKeyShortcuts` UI preference, which is on by default and saved with the other preferences. Users switch it off in the shortcut list (2.1.4).
- **Ctrl+/** always opens the shortcut list, so the preference can be switched back on.

| Keys | Action | Single-key |
| --- | --- | --- |
| F or N | Open order ticket | yes |
| B / S | Set side to BUY / SELL | yes |
| ? | Toggle the shortcut list | yes |
| Alt+T | Cycle strategy | no |
| Ctrl+/ | Toggle the shortcut list | no |
| Ctrl+Enter | Submit order (order ticket) | no |
| Escape | Close or clear | no |

react-hotkeys-hook ignores keys typed in form fields, so a dialog that must close on Escape while a field has focus uses `ModalFocusScope`'s `onEscape`.

### The docking layout

flexlayout-react renders tab buttons and per-tab close controls as `div`s that cannot take focus. VETA fills them with real buttons:

- `TabSelectButton` wraps each tab title.
- `LAYOUT_ICONS.close` renders the close icon as a button.

Enter or Space on either fires a click, which bubbles to flexlayout's own handler, so they need no handler of their own.

flexlayout also keeps off-screen copies of every tab button to use as drag images. `LayoutRoot` marks that container `inert` so Tab skips them.

flexlayout's tab toolbar buttons are sized in `src/index.css`. Its stylesheet removes their focus outline, so the same rule restores a `:focus-visible` ring.

## Alternatives to dragging

WCAG 2.5.7 requires every drag to have a single-pointer alternative. The same controls also work from the keyboard.

| Drag | Alternative |
| --- | --- |
| Panel picker: drag a panel into the layout | Click it to add it, then place it with the arrange dialog. |
| Docking layout: drag a tab to another group or an edge | The tabset toolbar's **Move or resize panel** button opens the arrange dialog. It moves the panel earlier or later in its group, to the previous or next group, or docks it on any edge of the workspace. Pinned panels cannot be moved. |
| Docking layout: drag a splitter | **Wider**, **Narrower**, **Taller** and **Shorter** in the arrange dialog, 10% of the shared space per press. The dialog shows the panel's current share. |
| Docking layout: drag a tab out of the window | The **Open panel in new window** toolbar button. |
| Grid: drag a header edge or a header | The **columns** button (blotter, executions, child orders, algo monitor, fill tape, market ladder) lists every column with buttons to change its width by 20 px and move it left or right. |
| Price chart: drag to pan, wheel to zoom | The chart toolbar's Earlier, Later, Zoom in, Zoom out and Fit buttons. |

The flexlayout moves and resizes live in `src/components/dashboard/layoutArrange.ts` as functions that return flexlayout actions, with unit tests. The chart steps live in `src/utils/chartRange.ts`. Native `type="range"` sliders and resizable text areas need nothing extra: a click on a slider's track sets its value, and browsers own the text area handle.

## Live data, motion and status messages

| Criterion | How VETA meets it |
| --- | --- |
| 2.2.1 Timing adjustable | Sessions last 8 hours. Two minutes before the end, an alert dialog offers **Stay signed in** (see [Session length](/veta-trading-platform/platform/security/#session-length)). Alert toasts dismiss after 8 seconds, but the timer holds while the pointer or focus is on the toast, and every alert stays in Alert Centre. Quote and RFQ expiry times belong to live market events, which the real-time exception covers. |
| 2.2.2 Pause, stop, hide | Pulsing status dots and the critical-alert border stop when **Reduce motion** is on (header controls) or the operating system asks for reduced motion. Live prices are the trading activity itself; a panel can be hidden by closing it. |
| 2.3.1 Three flashes | Price changes tint a single cell for 0.4 s, far below the size the general flash threshold applies to. The critical-alert border fades once every 2 seconds. Reduce motion removes both. |
| 4.1.3 Status messages | `LiveAnnouncer` mounts a polite and an assertive live region once, at the app root. `announce(text, urgency)` writes to them, and `<Announce message>` announces a message when it appears. New alerts are read out (critical ones assertively), as are quick trade, share link and password messages. The order ticket keeps its own persistent `aria-live` line. |

Screen readers ignore a live region that is added together with its text, so add `<Announce>` beside a transient message instead of putting `aria-live` on an element that mounts with the message.

`MotionPreference` sets `data-reduce-motion` on `<html>`; the rule at the end of `src/index.css` shortens every animation and transition except `.animate-spin`.

## What automation does not cover

axe finds roughly a third to a half of WCAG failures. The rest need manual review. The remaining phases of #1632 cover them:

- Colour use in charts and reflow at 320 px.
- A screen reader pass, and the accessibility statement.
