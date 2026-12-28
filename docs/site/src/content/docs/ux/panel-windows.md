---
title: Panels in their own window
description: Popping a panel out into a separate browser window, and how it returns to the workspace when that window closes.
---

Any panel can leave the workspace for a window of its own, for example to put a ladder on a
second screen. Use the **↗** button on the tab strip, **New window** in a panel's actions menu,
or a panel's own pop-out button, or drag its tab out of the browser window. All four take the
same path, so each one comes back when its window closes.

## While it is popped out

- The tab leaves the workspace, so the space it used goes to its neighbours.
- The new window keeps the panel's channel links and settings (such as the ladder's List or
  Tiles view). The opener passes the tab's config in the window's URL (`cfg`), because the tab
  has already left the saved layout by the time the window loads.
- A setting changed in the pop-out lasts for that window only.

## When the window closes

The panel goes back to where it was: the same tabset, the same position among its tabs, selected
if it was selected, with the same id, channel links and settings. If that tabset no longer exists
(for example, its last other tab was closed meanwhile), the panel joins the first tabset instead.

The workspace notices the window closing by checking it every half second. If the workspace page
itself is reloaded while a panel is popped out, it loses track of that window. Close the pop-out
and add the panel again from the component picker.

Code: `frontend/src/components/dashboard/popOut.ts` (placement capture and restore) and
`popOutTab` in `DashboardContext.tsx`.
