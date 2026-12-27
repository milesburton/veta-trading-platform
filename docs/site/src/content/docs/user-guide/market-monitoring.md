---
title: Market Monitoring
description: Watch live prices, charts, heatmaps, and news across the platform.
---

VETA provides several panels for monitoring market activity in real time.

## Market Ladder

The market ladder shows all instruments with live bid/ask prices, volumes, and price changes. Click any row to select the instrument and broadcast it to linked panels.

![Trading Dashboard](/veta-trading-platform/screenshots/01-trading-dashboard.png)

Features:

- **Search**: filter instruments by symbol or sector
- **Sector filter**: dropdown to show only a specific sector
- **Price flash**: green flash for uptick, red for downtick
- **Virtualised rendering**: handles hundreds of instruments smoothly

### List and tiles

The ladder has two views, chosen with the **Auto / List / Tiles** switch at the top of each ladder:

- **List**: the table of bid, ask, last price, change and a small trend line.
- **Tiles**: equal squares, one per instrument, each with its last price, change, a larger activity graph, and a background tinted by the day's move.
- **Auto** (the default): tiles when every instrument in the current filter fits on screen at once, otherwise the list. Narrowing the search or enlarging the panel can therefore switch it to tiles.

The choice is saved per ladder, with the workspace. Two ladders in the same workspace can show different views, for example a filtered tiles board beside a full list. A popped-out ladder opens in its saved view.

## Price Charts

The **Candle Chart** panel shows OHLCV candlestick data for the selected instrument. It responds to symbol selection from the market ladder or symbol search.

![Candle Chart panel](/veta-trading-platform/screenshots/panels/candle-chart.png)

A simple moving average (SMA) overlay is available from the toolbar above the chart:

- **SMA toggle**: shows or hides the average line, enabled by default
- **Period input**: sets the number of candles the average is computed over (default 20, range 2–200)

The line starts at the first candle on the chart. Until a full period of candles has loaded, each point is the average of the candles available up to that point, and the toolbar shows how many candles the average covers.

The line updates incrementally as new candles arrive rather than recomputing the full series on every tick.

## Market Heatmap

The heatmap shows all instruments as a treemap, coloured by percentage change from session open. A toggle sizes the tiles either by market capitalisation (the default) or by the size of the move.

![Market Heatmap](/veta-trading-platform/screenshots/07-market-heatmap.png)

- **Green**: price up from open
- **Red**: price down from open
- **Larger tiles**: higher market cap, or a larger move when sized by change

## News Feed

The news panel shows live headlines with sentiment scoring:

- **Positive** sentiment highlighted in green
- **Negative** sentiment highlighted in red
- Headlines tagged with related symbols

![News panel](/veta-trading-platform/screenshots/panels/news.png)

## System Status

The header bar shows live system status:

| Indicator                        | Meaning                                                       |
| --- | --- |
| Feed status (green dot + "live") | All data feeds are current                                    |
| Feed status (amber + "slow")     | Some feeds are delayed                                        |
| Feed status (red + "stale")      | Data feeds are offline                                        |
| Market Data depth (e.g. "5 sym · 3d") | Symbol count and average history depth across tracked symbols; the tooltip adds the minimum depth |
| Service health dots              | Green/red indicators for each backend service                 |

When the minimum data depth is below 7 days, analytics accuracy is limited. Below 6 hours, scenario analysis and volatility estimates are unreliable.

### Upgrade banner

When the platform is undergoing maintenance, an orange banner appears at the top of the screen:

> System upgrade in progress. Orders may be delayed or rejected.

Administrators control this banner, and it is dismissed automatically when the upgrade completes.
