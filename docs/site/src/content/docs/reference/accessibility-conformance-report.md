---
title: Accessibility conformance report
description: VETA's conformance with WCAG 2.2 levels A and AA, criterion by criterion, in the VPAT 2.5 (WCAG edition) format.
---

Accessibility Conformance Report, based on the ITI VPAT® 2.5 (WCAG edition) format.

| | |
| --- | --- |
| **Product** | VETA Trading Platform, web application |
| **Version** | Release 1.160 line, main branch as of 29 December 2026 |
| **Report date** | 29 December 2026 |
| **Contact** | [GitHub issues](https://github.com/milesburton/veta-trading-platform/issues/new?title=Accessibility%3A%20) |
| **Standard** | [WCAG 2.2](https://www.w3.org/TR/WCAG22/) levels A and AA. This also covers WCAG 2.1 and 2.0 at A and AA. |
| **Statement** | [Accessibility statement](/veta-trading-platform/user-guide/accessibility/) |

## Evaluation methods

- **Automated gate on every change**, run by the required Playwright shards against a mocked gateway in Chromium:
  - axe-core with the WCAG A and AA tags on every panel, for the admin, trader, sales and external client roles;
  - text contrast on every panel in all four themes.
- **Custom Playwright checks:**
  - mouse-only controls, a focus walk on each role's default workspace, and keyboard-only flows;
  - single-pointer alternatives to dragging;
  - reflow at 320×640, 320×256 and 640×400, and text spacing on every panel;
  - hover content, the accessibility tree, form field boundary contrast in all four themes, label in name, and heatmap text contrast.
- **Review** of each criterion against the code by the development team.
- **Not yet done:** listening tests with screen readers (NVDA, JAWS, VoiceOver), and testing in Firefox and Safari.

The checks are described in the [accessibility testing guide](/veta-trading-platform/development/testing/accessibility/).

## Applicable standards

| Standard | Included |
| --- | --- |
| WCAG 2.2 level A | Yes |
| WCAG 2.2 level AA | Yes |
| WCAG 2.2 level AAA | No |

## Terms

- **Supports:** the functionality meets the criterion without known defects, or meets it with an equivalent facilitation.
- **Partially supports:** some functionality does not meet the criterion.
- **Does not support:** most functionality does not meet the criterion.
- **Not applicable:** the criterion is not relevant to the product.

## Table 1: Level A

| Criterion | Conformance | Remarks |
| --- | --- | --- |
| 1.1.1 Non-text content | Supports | Charts are named figures, with a **Table** view of their data. Chart drawings and decorative symbols are hidden from assistive technology, and symbol-only buttons have text names. Images in the tree are checked for names on every panel. |
| 1.2.1 Audio-only and video-only (prerecorded) | Not applicable | No audio or video content. |
| 1.2.2 Captions (prerecorded) | Not applicable | No audio or video content. |
| 1.2.3 Audio description or media alternative (prerecorded) | Not applicable | No audio or video content. |
| 1.3.1 Info and relationships | Supports | Banner, navigation and main landmarks. Each panel is a region with a heading. Blotters and other grids are tables with column headers and `aria-sort`; market ladder rows are buttons whose names read the whole quote. Form fields are labelled. |
| 1.3.2 Meaningful sequence | Supports | Reading and focus order follow the visual layout; checked by the focus walk. |
| 1.3.3 Sensory characteristics | Supports | Instructions do not rely on shape, position or sound alone. |
| 1.4.1 Use of colour | Supports | Status dots differ in shape, sentiment shows ▲ and ▼, up and down candles differ in fill, and signed values keep their sign. |
| 1.4.2 Audio control | Not applicable | VETA plays no sound. |
| 2.1.1 Keyboard | Supports | Every clickable element is checked for keyboard access on every panel. Dragging has keyboard-operable alternatives. Chart tooltips appear on hover only, and their values are in each chart's **Table** view. |
| 2.1.2 No keyboard trap | Supports | The focus walk fails if focus sticks. Dialogs keep focus inside while open and release it on close. |
| 2.1.4 Character key shortcuts | Supports | Single-key shortcuts can be switched off in the shortcut list. |
| 2.2.1 Timing adjustable | Supports | A dialog two minutes before the 8-hour session ends offers **Stay signed in**. Toasts hold while hovered or focused. Quote expiry is a real-time event exception. |
| 2.2.2 Pause, stop, hide | Supports | **Reduce motion** and the operating system setting stop pulsing and flashing. Panels with live data can be closed. |
| 2.3.1 Three flashes or below threshold | Supports | Price-change tints last 0.4 s on a single cell. The critical-alert border fades every 2 seconds. |
| 2.4.1 Bypass blocks | Supports | **Skip to workspace** link, plus landmarks. |
| 2.4.2 Page titled | Supports | The title names the current workspace. |
| 2.4.3 Focus order | Supports | Checked by the focus walk; hidden drag images are inert. |
| 2.4.4 Link purpose (in context) | Supports | Link text or name states the destination. |
| 2.5.1 Pointer gestures | Supports | No multipoint or path gestures are required; chart pan and zoom have buttons. |
| 2.5.2 Pointer cancellation | Supports | Actions run on click, which completes on pointer release. |
| 2.5.3 Label in name | Supports | Checked on every panel: a labelled control's name contains its visible text. |
| 2.5.4 Motion actuation | Not applicable | No motion-operated functions. |
| 3.1.1 Language of page | Supports | `lang="en"`. |
| 3.2.1 On focus | Supports | Focus does not change context. The workspace sidebar widens on focus but keeps its place. |
| 3.2.2 On input | Supports | Changing a setting does not change context unexpectedly. |
| 3.2.6 Consistent help | Supports | The user guide and accessibility links sit in the same place in the header on every screen, and in the sign-in page footer. |
| 3.3.1 Error identification | Supports | Order ticket errors appear in an alert, and the field in error is `aria-invalid` and described by the message. Sign-in errors use an alert. |
| 3.3.2 Labels or instructions | Supports | Every field has a label, checked by axe. |
| 3.3.7 Redundant entry | Supports | No process asks for the same information twice. |
| 4.1.1 Parsing | Supports | Obsolete in WCAG 2.2 and always met. Reported for WCAG 2.1. |
| 4.1.2 Name, role, value | Supports | Selected tabs use `aria-current`, toggles report `aria-expanded` or `aria-pressed`, and dialogs are named and modal. Checked by axe and the tree checks. |

## Table 2: Level AA

| Criterion | Conformance | Remarks |
| --- | --- | --- |
| 1.2.4 Captions (live) | Not applicable | No live audio. |
| 1.2.5 Audio description (prerecorded) | Not applicable | No video. |
| 1.3.4 Orientation | Supports | No orientation lock. |
| 1.3.5 Identify input purpose | Supports | Sign-in and password fields use `autocomplete` values. |
| 1.4.3 Contrast (minimum) | Supports | 4.5:1 for text in all four themes, gated on every panel. Heatmap tile text, which is SVG, is checked separately on every colour band in all four themes. |
| 1.4.4 Resize text | Supports | 200% zoom on a 1280 px screen uses the single-column layout with nothing cut off. |
| 1.4.5 Images of text | Supports | No images of text. |
| 1.4.10 Reflow | Supports | At 320 px wide, and at 256 px tall, nothing outside a data table needs sideways scrolling. Data tables scroll inside their panel, as two-dimensional content. |
| 1.4.11 Non-text contrast | Supports | Form field boundaries reach 3:1 in all four themes, gated on every panel. Focus indicators and chart elements use theme tokens. Native checkboxes keep the browser's own styling. |
| 1.4.12 Text spacing | Supports | No panel clips text with the WCAG spacing applied. |
| 1.4.13 Content on hover or focus | Partially supports | Heatmap, vol surface and scenario matrix cards meet the criterion: they can be dismissed with Escape, hovered and kept open. Chart tooltips can be dismissed with Escape and stay while the pointer is on the chart. However, they follow the pointer, so the pointer cannot move onto them. |
| 2.4.5 Multiple ways | Supports | Panels are reached from workspace tabs, the workspace list and the panel picker. |
| 2.4.6 Headings and labels | Supports | The workspace `h1` and each panel's `h2` name their content, and layout controls are named in terms of panels. |
| 2.4.7 Focus visible | Supports | Checked for every control reached in the focus walk. |
| 2.4.11 Focus not obscured (minimum) | Supports | Focused elements are checked to be on screen. Scroll containers keep focused rows clear of sticky table headers. |
| 2.5.7 Dragging movements | Supports | Single-pointer alternatives for docking, moving and resizing panels, column width and order, and chart panning. |
| 2.5.8 Target size (minimum) | Supports | 24×24 px targets, checked by axe on every panel. |
| 3.1.2 Language of parts | Supports | All content is English. |
| 3.2.3 Consistent navigation | Supports | The header, quick trade bar and workspace sidebar keep their order on every screen. |
| 3.2.4 Consistent identification | Supports | Controls with the same function use the same names, for example **Pop out panel** and **Move or resize panel**. |
| 3.3.3 Error suggestion | Supports | Order ticket messages say what is wrong and the limit that applies. |
| 3.3.4 Error prevention (legal, financial, data) | Supports | Orders are checked against trading limits before they can be sent, the ticket previews the order, quick trade fills the ticket rather than sending, and open orders can be cancelled. |
| 3.3.8 Accessible authentication (minimum) | Supports | Sign-in fields support password managers and paste. Single sign-on is offered, and no cognitive test is used. |
| 4.1.3 Status messages | Supports | A polite and an assertive live region announce alerts and status messages without moving focus. |

## Legal disclaimer

This report describes the product as evaluated on the date above. It is provided for information and is updated when the product's accessibility changes. "VPAT" is a registered trademark of the Information Technology Industry Council (ITI).
