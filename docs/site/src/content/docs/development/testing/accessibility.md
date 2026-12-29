---
title: Accessibility (WCAG 2.2 AA)
description: Required Playwright gates for WCAG 2.2 AA. Every panel is checked with axe-core and for keyboard reachability, and keyboard-only flows cover the layout and dialogs.
---

VETA targets **WCAG 2.2 level AA**. 2.2 AA includes every 2.1 AA success criterion, so meeting it also meets the 2.1 AA commitment. Epic [#1632](https://github.com/milesburton/veta-trading-platform/issues/1632) tracks the full programme.

**Files:** [`frontend/tests/accessibility.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/accessibility.spec.ts), [`frontend/tests/keyboard.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/keyboard.spec.ts), [`frontend/tests/colour-charts.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/colour-charts.spec.ts), [`frontend/tests/reflow.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/reflow.spec.ts), [`frontend/tests/screen-reader.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/screen-reader.spec.ts), [`frontend/tests/conformance.spec.ts`](https://github.com/milesburton/veta-trading-platform/blob/main/frontend/tests/conformance.spec.ts)
**Run:** `cd frontend && npx playwright test tests/accessibility.spec.ts tests/keyboard.spec.ts tests/colour-charts.spec.ts tests/reflow.spec.ts tests/screen-reader.spec.ts tests/conformance.spec.ts`
**Where it runs:** the required "Playwright UI tests" shards run it with the rest of the suite.

## What it does

For each persona it signs in to the mocked gateway, then for every panel in `PANEL_IDS` (from `tests/helpers/panelIds.ts`):

1. Reloads to the default layout.
2. Opens the panel from the component picker. If a singleton panel is already open, it closes the picker with Escape.
3. Runs axe-core with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` (`WCAG_AA_TAGS` in `tests/helpers/a11y.ts`).
4. Looks for mouse-only controls (`mouseOnlyTargets` in `tests/helpers/keyboard.ts`, criterion 2.1.1).

Any violation fails the test. The failure message lists each panel, rule, impact and the first five nodes with axe's failure summary.

That run uses the default dark theme. Text contrast depends on the theme, so each persona is run again in **darker**, **light** and **high-contrast**, opening every panel and running axe's `color-contrast` rule only (`contrastViolations`). The theme is set before sign-in with `useTheme(page, theme)`, which writes `veta-theme` to local storage.

Both helpers hide the decorative page glow before scanning. It is a `::before` layer on `body` and `#root`, and axe cannot see past pseudo-element content: with it in place, axe reported every text node as "incomplete" and the contrast rule checked nothing. The glow is kept faint enough not to matter (see [Colour and contrast](#colour-and-contrast)).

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

### Colour and charts

`colour-charts.spec.ts` opens the price chart's data table from the keyboard and checks its columns and rows, then closes it again. For each theme it checks that a hard-coded accent (`text-emerald-400`) resolves to the expected shade, and that the lowest text tier (`text-subtle`) meets 4.5:1 on `bg-surface`.

### Live data and time limits

`live-data.spec.ts` covers the session warning: it appears with a countdown and takes focus, Stay signed in clears it, no answer signs the user out, and nothing shows while hours remain. It also checks that the Reduce motion toggle and the operating system setting both stop pulsing and flashes while spinners keep turning, and that quick trade feedback reaches the live region without moving focus.

### Reflow and text

`reflow.spec.ts` loads the sign-in page and the admin and trader dashboards at 320×640, 320×256 and 640×400 (200% zoom of a 1280×800 screen). It fails if anything outside a scrolling panel reaches past the right edge, or the page scrolls sideways. At 320 px it also switches tabs, checks the arrange button is gone, and opens the Kill Switch dialog to check it fits.

It then opens every admin panel and applies the 1.4.12 text spacing (line height 1.5, letter spacing 0.12em, word spacing 0.16em, paragraph spacing 2em). Any text clipped by a box that does not scroll, that was not clipped before, fails. It checks that the heatmap card shows on hover and on focus, stays while the pointer is on it, and closes on Escape. Finally it checks the sign-in fields' `autocomplete` values.

### Screen reader structure

`screen-reader.spec.ts` reads the page the way a screen reader receives it: the accessibility tree.

- **Landmarks:** the trader dashboard has one banner, the workspace navigation and a main landmark named after the workspace.
- **Skip link and title:** the first Tab press reaches **Skip to workspace**, which moves focus to the main landmark. The `h1` and the page title name the workspace and follow a workspace switch.
- **Panel regions:** every panel on show is a region whose `h2` is its tab name.
- **Layout internals:** flexlayout's drag images and measuring text stay out of the tree.
- **Every admin panel:** a control's name may not contain a decorative symbol such as ⚙ or ↺, and no image may be unnamed.
- **Order ticket errors:** a quantity over the limit marks the field `aria-invalid` and gives it the message as its description.

### Criteria axe does not check

`conformance.spec.ts` covers three criteria that axe leaves out:

- **Form field boundaries (1.4.11):** every input, select and text area must reach 3:1 against its surroundings, by border or fill, in all four themes.
- **Label in name (2.5.3):** a control with an `aria-label` must include its visible text in that name, so voice control users can say what they see.
- **Heatmap text (1.4.3):** tile text is SVG, so the spec sets up one symbol per colour band and measures each label against its tile, in all four themes. It also checks that the canvas is light in the light themes and dark otherwise.

The [visual anomalies](/veta-trading-platform/development/testing/visual-anomalies/) gate uses the same tags in its per-scenario axe report.

## Fixing common findings

| Rule | Criterion | Usual fix |
| --- | --- | --- |
| `target-size` | 2.5.8 | Give the control a 24×24 px hit area (`w-6 h-6` or `min-w-6 min-h-6`), and `shrink-0` inside flex rows so a narrow panel does not squeeze it. |
| `label`, `select-name` | 1.3.1, 4.1.2 | Associate a `<label htmlFor>`, or add `aria-label` when no visible label fits. |
| `scrollable-region-focusable` | 2.1.1 | Make the scroll container a named `<section>` with `tabIndex` 0 so keyboard users can scroll it. |
| `svg-img-alt` | 1.1.1 | Recharts 2 puts `role="img"` on scatter symbols with no name. Hide the chart with `aria-hidden` and give a text alternative: an `sr-only` summary plus a data table. |
| `color-contrast` | 1.4.3 | Use the grey tiers down to `text-subtle`, never `text-divider`, for text. White text needs a 700 fill. See [Colour and contrast](#colour-and-contrast). |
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
| `ChartFigure` (`src/components/ChartFigure.tsx`) | Wrap every chart. It names the chart and adds a **Table** button that lays the chart's data over it as a table. Give it `columns` (label and value function per column) and `rows`. |
| `Glyph` (`src/components/Glyph.tsx`) | A decorative symbol in a control. Screen readers skip it; give `label` when the symbol is the control's only content. |
| `PanelRegion` (`src/components/dashboard/PanelRegion.tsx`) | Wraps every panel's content in the dashboard factory: a region named by a visually hidden `h2` with the tab name. |
| `WorkspaceMain` and `SkipToWorkspace` (`src/components/WorkspaceMain.tsx`) | The main landmark, its `h1` and the page title, and the skip link that reaches it. |
| `fieldErrorProps(errors, field)` (`src/components/OrderTicket/fieldErrors.ts`) | `aria-invalid` and `aria-describedby` for an order ticket field that an error names. The field's `id` must match the diagnostic's `field`. |
| `useHoverCard<T>()` (`src/hooks/useHoverCard.ts`) | Content shown on hover or focus. Call `show(data)` on enter and focus, `hideSoon` on leave, `hide` on blur, and spread `cardProps` on the card. |
| `useNarrowViewport()` (`src/hooks/useNarrowViewport.ts`) | True below 768 px. Use it for layout that must change shape, not only size, on a narrow screen. |
| `readableTextOn(rgb)` (`src/utils/contrast.ts`) | Black or white text for a fill computed at run time, such as a heat cell. Always 4.58:1 or more. |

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

## Colour and contrast

| Criterion | How VETA meets it |
| --- | --- |
| 1.4.3 Contrast (text) | Every theme's grey tiers reach 4.5:1 on panel surfaces, down to `subtle` (gray-600). `divider` (gray-700) is for borders, disabled items and separators such as "·", never for words. Per-theme contrast on every panel is gated. |
| 1.4.1 Use of colour | Status dots differ in shape as well as colour: `StatusDot` draws ok as a filled circle, warning as a diamond, error as a square, starting as a pulsing ring and unknown as a hollow ring. Off and away states elsewhere are hollow rings. News sentiment shows ▲ or ▼, up candles are hollow and down candles filled, and signed values keep their minus sign. |
| 1.4.11 Non-text contrast | Form fields with a `border-divider` or `border-panel` border take the `subtle` grey (`gray-600`) from a rule at the end of `src/index.css`, which reaches 3:1 against panels in every theme; focus border colours still take over. Chart axes, grid lines and tooltips use the `--chart-*` tokens, which the light themes override. The heatmap palette (`--heat-*`) follows the theme: the light and high-contrast themes get a light canvas and their own fills, and each band's text colour is a token chosen to reach 4.5:1 on that band. `ThemedMarketHeatmap` calls `useThemeColors` (in `tokens.ts`), so the heatmap re-renders when `data-theme` changes. |
| 1.1.1 Non-text content | Each chart sits in a `ChartFigure`, named, with its data available as a table. The order progress donut is an image labelled with its percentages, and the Sankey diagram has its own table view. |

**Accent colours.** Components hard-code Tailwind accent shades tuned for dark panels, such as `text-emerald-400` or `bg-red-900/40`. `tailwind.config.cjs` points each accent utility at a CSS variable with the stock colour as fallback, and its `accessibleAccents` plugin remaps them under `[data-theme="light"]` and `[data-theme="high-contrast"]`:

| Utility | Light themes use |
| --- | --- |
| `text-*-50` to `-100` | 950 |
| `text-*-200` | 900 |
| `text-*-300` to `-700` | 800 |
| `bg-*-800`, `-900`, `-950` | 200, 100, 50 |
| `border-*-700` to `-950` | 400 to 100 |

So a light-on-dark tint becomes dark-on-light without touching the component. Solid fills from 400 to 700 keep their shade: put `text-white` on a 700 fill (4.5:1 or more for every hue) and darken it on hover with `hover:brightness-90`, not a lighter shade.

**Page glow.** The violet glow behind the page uses `--page-glow`: 15% in dark, 6% in darker and light. At those strengths `text-subtle` still meets 4.5:1 where the glow is strongest. High-contrast has no glow.

## Reflow and text

| Criterion | How VETA meets it |
| --- | --- |
| 1.4.10 Reflow | Below 768 px, `ResponsiveLayout` (`src/components/dashboard/ResponsiveLayout.tsx`) shows the workspace as a single tab group: every panel is a tab, and the selected one fills the width. Docking, dragging, splitting and the arrange button are switched off there; the saved layout is untouched and comes back on a wider screen. The header rows wrap instead of clipping, and the page scrolls down rather than across. The workspace sidebar overlays the content as a 32 px rail. |
| 1.4.4 Resize text | 200% zoom on a 1280 px screen is a 640 px viewport, so it gets the same narrow layout. |
| 1.4.12 Text spacing | No panel clips text when the WCAG spacing is applied. Tab titles in the narrow layout wrap. |
| 1.4.13 Content on hover or focus | Heatmap, vol surface and scenario matrix cards use `useHoverCard`. The card is placed where the pointer entered, so the pointer can move onto it; it stays for 200 ms after the pointer leaves; and Escape closes it until the pointer leaves the trigger. Controls that appear on hover (workspace, news source, column freeze and alert mute buttons) also appear on focus. Chart tooltips follow the pointer, so they cannot be hovered; `ChartFigure` hides them on Escape until the pointer leaves the chart. |
| 1.3.4 Orientation | Nothing locks the orientation. |
| 1.3.5 Input purpose | The sign-in form uses `username` and `current-password`. The password change form uses `current-password` and `new-password`. |

`narrowLayoutJson(json, selectedId)` (`src/components/dashboard/narrowLayout.ts`) builds the single-group model from the saved one. In narrow mode only tab selection and closing reach the saved model: closing goes through `removeTabById`, and new panels are selected when they appear.

`OverflowBar` hides header controls that do not fit behind a menu button. It re-measures when the bar or any control changes size, one frame later, so hiding a control cannot re-trigger the measurement in the same frame.

## Screen readers

| Criterion | How VETA meets it |
| --- | --- |
| 1.3.1 Info and relationships, 2.4.1 Bypass blocks | The header is the banner, the workspace sidebar is the navigation, and the workspace is the main landmark. **Skip to workspace** is the first stop for Tab. Each panel is a region with a heading. Blotters and other grids are real tables with column headers and `aria-sort`. Market ladder rows are buttons whose names read the whole quote. |
| 2.4.2 Page titled | The title starts with the workspace name, for example "Trading workspace, VETA Trading Platform". |
| 2.4.6 Headings and labels | The `h1` names the workspace, and each panel's `h2` is its tab name. flexlayout's controls are named in terms of panels ("Close selected panel", "Maximise panel group") through `i18nMapper` in `ResponsiveLayout`. |
| 4.1.2 Name, role, value | Tab buttons say which tab is selected with `aria-current`. Toggles that open a menu or section report `aria-expanded`. Symbols such as ⚙, ↺ and ▸ are hidden from screen readers, and symbol-only buttons have a text name. Chart drawings and legends are hidden: the figure's name and its data table carry the content. |
| 3.3.1 Error identification | An order ticket field with an error is `aria-invalid` and described by the message box, which is a `role="alert"` region. |

flexlayout puts unnamed SVGs in its toolbar buttons, so `layoutIcons.tsx` provides copies marked `aria-hidden`. `useInertTabStamps` adds `aria-hidden` to the drag images and to the hidden "FindBorderBarSize" measuring text, as well as `inert`.

## Statement and conformance report

The [accessibility statement](/veta-trading-platform/user-guide/accessibility/) is for users. The [accessibility conformance report](/veta-trading-platform/reference/accessibility-conformance-report/) assesses each WCAG 2.2 A and AA criterion for procurement. Both are linked from the header and the sign-in page footer. When a change affects a criterion, update both, along with their review dates.

## What automation does not cover

axe finds roughly a third to a half of WCAG failures. The rest need manual review. The remaining phases of #1632 cover them:

- Listening with NVDA, JAWS and VoiceOver. The tree checks above confirm what each screen reader receives, not how it reads it out.
- The accessibility statement.
