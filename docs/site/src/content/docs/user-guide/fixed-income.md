---
title: Fixed Income
description: Bond pricing, yield curves, spread analysis, duration ladders, rate options, and vol surfaces.
---

VETA provides a fixed income analytics suite for government and corporate bond traders.

![Fixed Income Workspace](/veta-trading-platform/screenshots/05-fixed-income.png)

## FI Trading workspace

FI traders (trading style: `fi_voice`) land on the **FI Trading** workspace by default, which includes:

- Yield Curve panel
- Spread Analysis panel
- Duration Ladder panel
- Vol Surface panel

Navigate to this workspace via `?ws=ws-fi-trading` or select it from the workspace picker. A separate `ws-fi-analysis` workspace is available for deeper credit and curve research.

## Yield Curve

The **Yield Curve** panel shows a Nelson-Siegel interpolated spot yield curve with forward rates. It visualises the term structure from 3-month to 30-year maturities.

![Yield Curve panel](/veta-trading-platform/screenshots/panels/yield-curve.png)

## Spread Analysis

Compute credit spreads for corporate bonds against the government curve:

![Spread Analysis panel](/veta-trading-platform/screenshots/panels/spread-analysis.png)

| Spread    | Description                                                                |
| --- | --- |
| G-Spread  | Simple yield spread against the interpolated government curve              |
| Z-Spread  | Zero-volatility spread: constant spread over the spot curve that prices the bond |
| OAS       | Option-Adjusted Spread: adjusts for any embedded optionality               |

Click **Compute Spreads** to calculate all three metrics for the selected bond.

## Duration Ladder

The duration ladder shows **DV01 key-rate attribution** across tenor buckets:

- Portfolio DV01 summary at the top
- Stacked bar chart showing exposure by maturity bucket (3m, 1y, 2y, 5y, 10y, 30y)
- Useful for identifying interest rate risk concentrations

![Duration Ladder panel](/veta-trading-platform/screenshots/panels/duration-ladder.png)

## Rate Options

The **Rate Options (Black-76)** panel, on the FI Analysis workspace (`?ws=ws-fi-analysis`), prices interest rate options off the same Nelson-Siegel curve as the Yield Curve panel:

| Instrument | Underlying | Side | Inputs |
| --- | --- | --- | --- |
| Swaption | Forward swap rate, semi-annual fixed leg | Payer or receiver | Expiry, swap tenor, strike %, vol |
| Cap / Floor | Quarterly forward rates; the first period is already fixed, so the strip starts at the 3m reset | Cap (call) or floor (put) | Length, strike %, vol |
| Bond option | Forward price of a semi-annual coupon bond that starts at expiry | Call or put | Expiry, bond life, coupon, strike per 100, vol |

Volatility is Black (lognormal). The premium is shown in basis points of notional for swaptions, caps and floors, and per 100 for bond options, with the PV in dollars. **Strike = ATM** sets the strike to the forward so you can price at the money.

| Greek | Meaning (all in PV dollars) |
| --- | --- |
| Delta | Change for +1bp in the forward rate (or +1.00 in the forward bond price) |
| Gamma | Change in delta for a further +1bp (or +1.00) |
| Vega | Change for +1 vol point |
| Theta | Change per calendar day, curve held fixed |
| DV01 | Change for a +1bp parallel shift of the whole curve, including the annuity and discounting |

Caps and floors also list each caplet (or floorlet) with its reset, forward rate and PV. The service endpoint is `POST /analytics/rate-option` through the gateway.

## Vol Surface

The **Vol Surface** panel displays an implied volatility heatmap:

- 5 expiries by 9 strikes (moneyness from 0.70 to 1.30)
- Click any cell to prefill the Option Pricing panel with that strike and expiry
- OTM puts show higher IV due to skew
- Darker colours indicate higher implied volatility

![Vol Surface panel](/veta-trading-platform/screenshots/panels/vol-surface.png)

## Bond Order Ticket

Switch to the **Bond** tab in the order ticket to place FI orders:

1. Select a bond from the dropdown.
2. Enter a yield.
3. Review the computed bond price (clean + accrued = dirty).
4. Submit the order.
