---
title: Accessibility statement
description: How accessible VETA is, what it does not yet do, and how to report a problem.
---

VETA aims to be usable by everyone who trades on it, including people who use a keyboard instead of a mouse, a screen reader, screen magnification, voice control, or high-contrast settings.

## Conformance status

VETA **partially conforms** to the [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) at level AA. Level 2.2 AA includes every 2.1 AA requirement. "Partially conforms" means that a small number of parts, listed under [Known limitations](#known-limitations), do not yet fully meet the standard.

Each requirement is assessed one by one in the [accessibility conformance report](/veta-trading-platform/reference/accessibility-conformance-report/).

This statement was last reviewed on 29 December 2026.

## What you can do

- **Keyboard.** Every panel and control works from the keyboard. **Skip to workspace** is the first Tab stop. Tab buttons, close buttons, column headers and table rows all take focus, and focus is always visible.
- **Shortcuts.** Single-key shortcuts (F, N, B, S, ?) can be switched off in the shortcut list (Ctrl+/).
- **Screen readers.** The header, workspace navigation and workspace are landmarks, and every panel is a named region with a heading. Charts have a **Table** button that shows their data as a table. Status messages, such as alerts and quick trade results, are read out without moving focus.
- **No dragging needed.** The **Move or resize panel** button docks, moves and resizes panels. Column lists change column widths and order, and the chart toolbar pans and zooms.
- **Zoom and small screens.** Below 768 px wide, or at 200% zoom on a laptop screen, panels become tabs in a single column, and the page scrolls down rather than sideways.
- **Colour and contrast.** There are four themes: Dark, Darker, Light and High contrast. Text and form fields meet the contrast requirements in all four. Status is never shown by colour alone.
- **Motion.** **Reduce motion** in the header, or your operating system's setting, stops pulsing and flashing.
- **Time limits.** Sessions last 8 hours. Two minutes before the end, a dialog offers **Stay signed in**.

## Known limitations

- **Chart tooltips** follow the pointer, so the pointer cannot rest on them, and they do not appear from the keyboard. Escape hides them. The same values are in each chart's **Table** view.
- **Screen readers have not yet been tested by listening.** VETA's structure, names and states are checked automatically against the accessibility tree that screen readers use. A listening test with NVDA, JAWS and VoiceOver is still to be done.
- **Browsers.** Automated tests run in Chromium (Chrome and Edge). Firefox and Safari have not been tested separately.
- **Narrow screens.** Below 768 px, panels cannot be docked side by side; each panel is a tab instead.

## Scope

This statement covers the VETA web application, including panels opened in their own window. It does not cover:

- the desktop (Electron) build, which shows the same interface but has not been evaluated separately;
- linked tools such as Grafana;
- this documentation site.

## How VETA is tested

Every change must pass automated accessibility tests before it can be merged:

- axe-core runs against every panel for every role;
- keyboard-only flows and a focus walk;
- contrast in all four themes;
- reflow at 320 px, text spacing, and checks of the accessibility tree.

The [accessibility testing guide](/veta-trading-platform/development/testing/accessibility/) describes each check.

## Report a problem

If something in VETA is hard or impossible to use, [open an issue on GitHub](https://github.com/milesburton/veta-trading-platform/issues/new?title=Accessibility%3A%20). Say which panel or screen it was, what you were trying to do, and which browser and assistive technology you use. Accessibility problems are treated as bugs.
