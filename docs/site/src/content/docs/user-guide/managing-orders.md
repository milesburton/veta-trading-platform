---
title: Managing Orders
description: Monitor, hold, cancel, and manage orders through the order blotter.
---

The **Order Blotter** shows all your orders with real-time status updates. It supports multi-select, bulk actions, and permission-gated order management.

![Order Blotter](/veta-trading-platform/screenshots/ug-blotter-multiselect.png)

## Order lifecycle

Every order progresses through a status lifecycle:

| Status    | Colour | Description                                       |
| --- | --- | --- |
| Pending   | Amber  | Submitted, awaiting OMS validation                |
| Working   | Blue   | Actively being executed by an algo strategy       |
| Filled    | Green  | Fully filled. All shares executed.                |
| Held      | Yellow | Paused by trader, desk-head, or risk-manager      |
| Cancelled | Orange | Cancelled before completion                       |
| Rejected  | Red    | Rejected by risk engine or OMS                    |
| Expired   | Grey   | Time limit reached without full fill              |

## Selecting orders

- **Click** a row to select it and broadcast to linked panels.
- **Ctrl+Click** (or Cmd+Click) to toggle individual rows.
- **Shift+Click** to select a range of rows.
- **Checkbox column**: click the header checkbox to select all, or click individual checkboxes per row.

When multiple orders are selected, a blue bar appears showing the count with a **Clear** button.

## Right-click actions

Right-click any order (or a multi-selection) to open the context menu:

| Action               | Available to                                  | Description                            |
| --- | --- | --- |
| Select and broadcast | Everyone                                      | Focus this order across linked panels  |
| View asset in ladder | Everyone                                      | Navigate the market ladder to this asset |
| Create similar order | Traders, single order only                    | Open the order ticket pre-filled from this order |
| Copy order ID        | Everyone                                      | Copy the order ID to clipboard         |
| Hold                 | Traders (own), desk-head, risk-manager, admin | Pause active orders                    |
| Unhold               | Traders (own), desk-head, risk-manager, admin | Resume held orders                     |
| Cancel               | Traders (own), desk-head, risk-manager, admin | Cancel active or held orders           |
| Force Kill           | Admin, risk-manager only                      | Immediately terminate orders           |

Traders can only manage their own orders. Desk-heads, risk-managers and admins can manage any order in the blotter. Force Kill is limited to admins and risk-managers.

## Sorting and filtering

- Click any column header to sort ascending or descending.
- Right-click a header for sort, filter, and conditional formatting options.
- Use the **Filter Bar** below the toolbar to build filter expressions (AND/OR logic with 13 operators).

## Totals and pivoting

Both are buttons in the toolbar. They follow the active filters, cover every matching order from the last 24 hours (not only the rows on screen), and are remembered for your account.

- **Summary** adds a line of totals and averages: number of orders, total and filled quantity, filled value, average order quantity and average fill price.
- **Pivot** replaces the list with a table. Choose the rows, the columns and the figure to show. Rows and columns can be asset, side, strategy, status, desk or the user who booked the order. Click **Pivot** again to return to the list.

Filled value shows `n/a` when the orders are in more than one currency. Average fill price shows `n/a` when they cover more than one asset or nothing has filled.

## Conditional formatting

Click **Format** in the toolbar to define colour rules. For example:

- Highlight all SELL orders in red.
- Background all filled orders in green.
- Bold any order with quantity above 10,000.

Rules can be scoped to the entire row or a specific cell.

## Child orders

Click an order in the blotter to see its child slices in the **Child Orders** panel. Each algo strategy breaks the parent into execution slices showing:

- Slice timing and quantity
- Fill price and venue
- Liquidity flag (MAKER/TAKER)
- Commission

![Child Orders panel](/veta-trading-platform/screenshots/panels/child-orders.png)

A slice marked **resting** (dashed outline) is waiting on the venue at its limit price instead of being cancelled when it did not fill at once. It fills as the market trades at its price, and it ends when it is filled, its time is up or its parent is cancelled. Hover over the badge to see how much is left, at what price, and until when.
