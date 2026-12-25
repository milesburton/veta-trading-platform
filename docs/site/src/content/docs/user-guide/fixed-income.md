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

### Strategies

Switch the panel from **Single option** to **Strategy** to price several options of one family together. Pick the family (swaptions, caps and floors, or bond options), a strategy, a centre strike and a width (the strike spacing, in bp for rates or points for bond options):

| Strategy | Legs (K = centre strike, w = width) | Swaptions | Caps / floors | Bond options |
| --- | --- | --- | --- | --- |
| Straddle | long call K, long put K | Payer + receiver | Cap + floor | Call + put |
| Strangle | long put K−w, long call K+w | Receiver + payer | Floor + cap | Put + call |
| Bull spread | long call K, short call K+w | Payer spread | Cap spread | Bull call spread |
| Bear spread | long put K, short put K−w | Receiver spread | Floor spread | Bear put spread |
| Risk reversal | short put K−w, long call K+w | Long payer | Collar (long cap, short floor) | Long call |
| Collar | long put K−w, short call K+w | Long receiver | Reverse collar | Collar (long put, short call) |
| Butterfly | +1 K−w, −2 K, +1 K+w (calls) | Payers | Caps | Calls |
| Condor | +1 K−1.5w, −1 K−0.5w, −1 K+0.5w, +1 K+1.5w (calls) | Payers | Caps | Calls |
| Ratio spread | long 1 call K, short 2 calls K+w | Payers | Caps | Calls |

"Call" means a call on the forward: a payer swaption, a cap, or a bond call. "Put" is a receiver, a floor, or a bond put. **Edit legs** copies the priced legs into **Custom legs**, where you can change each leg's option, strike and quantity (negative is short), or add up to eight legs.

The result shows:

- The net premium, as a debit or a credit, in bp of notional or per 100.
- Each leg's position, premium and PV.
- The net Greeks.
- The P&L at expiry against the forward, with the strikes and today's forward marked.
- The maximum profit, the maximum loss, and the breakevens. A maximum is "Unlimited" when the profile is still moving at the edge of the chart.

With the smile off, every leg uses the same Black vol unless a custom leg sets its own; with it on, each leg reads its vol off the smile (see below), and a custom leg's own vol becomes that leg's ATM vol. The expiry profile moves every forward by the same amount and keeps today's discounting. For caps and floors it treats every caplet as fixing at the moved forward. The endpoint is `POST /analytics/rate-option-strategy`.

![Rate option strategy builder](/veta-trading-platform/screenshots/05b-rate-option-strategies.png)

### Normal (Bachelier) vol

Rate options trade on normal vol, quoted in basis points. Pick **Normal (Bachelier)** in either mode to price on it instead of a Black (lognormal) vol.

| Instrument | Black vol input | Normal vol input | Vega quoted per |
| --- | --- | --- | --- |
| Swaptions, caps, floors | % of the forward (e.g. 20) | bp of rate (e.g. 85) | 1 vol point (Black) or 1bp of normal vol |
| Bond options | % of the forward price (e.g. 6) | price points (e.g. 6) | 1 vol point (Black) or 0.1 of a point |

The Bachelier model works from the absolute spread between forward and strike, so it stays sensible as rates near zero. Payer−receiver and cap−floor parity hold exactly, as they do under Black.

For a single swaption or bond option, the result also shows the **equivalent vol** in the other convention: the vol that gives the same price. Caps and floors are strips of options at different forwards, so they show no equivalent.

With a smile on, the normal model uses Hagan's normal SABR formula. Alpha is fitted so the ATM normal vol matches the input. Set β to 0 for a pure normal SABR.

![Swaption priced on a normal vol](/veta-trading-platform/screenshots/05d-rate-option-normal-vol.png)

### Volatility smile (SABR)

Tick **SABR smile** in either mode to stop using one flat vol. The vol field becomes the at-the-money vol, and every strike gets its own Black vol from the SABR model (Hagan's lognormal approximation). The smile has three inputs:

| Input | Effect | Default (rates / bond options) |
| --- | --- | --- |
| β beta | 0 behaves like a normal model, 1 is lognormal; lower beta adds skew | 0.5 / 1 |
| ρ rho | Correlation of the forward and its vol: the skew. Negative raises low-strike vols | −0.25 / +0.25 |
| ν nu | Vol of vol: the curvature, lifting both wings | 0.45 / 0.3 |

Alpha is solved for each option's own forward and expiry, so the ATM vol holds at every expiry. Each caplet therefore has its own vol, shown in the caplet table. The result shows:

- the vol at the strike (PV-weighted across caplets);
- each leg's vol, in strategy mode;
- the smile curve, with the priced strikes marked.

How the Greeks treat the smile:

- **Vega** is the change for +1 point of ATM vol, with the smile's shape held.
- **Delta and gamma** hold each strike's vol fixed (sticky strike).
- **DV01** reprices with the forwards moved, so the vols move along the smile.

The rates defaults are typical shapes, not market data. Set ρ and ν to match the desk's own marks.

![Risk reversal priced with a SABR smile](/veta-trading-platform/screenshots/05c-rate-option-smile.png)

## Rates Book

The **Rates Book** panel (the last tab in the Rate Options group in FI Analysis) is where rates trades are priced, booked and risk-managed. It has four views.

### Ticket

Pick a product, an index and the terms, then **Price** to see the mark or **Book trade** to book it.

| Product | Terms |
|---|---|
| Swap | OIS on the index; pay or receive fixed; spot or forward start; tenor; fixed rate |
| Swaption | Payer or receiver; European or Bermudan (annual or semi-annual); expiry; swap tenor; strike; Black vol; physical settlement |
| Cap / Floor | Tenor; strike; Black vol (quarterly caplets) |
| Bond option | Call or put on a forward bond; expiry; bond life; price strike; price vol; coupon |
| Strategy | Straddle, strangle, spreads, risk reversal, collar, butterfly or condor on swaptions or caps/floors |

| Index | Currency | Day count | Fixed leg | Spot lag |
|---|---|---|---|---|
| SOFR | USD | ACT/360 | Annual | T+2 |
| SONIA | GBP | ACT/365F | Annual | T+0 |
| €STR | EUR | ACT/360 | Annual | T+2 |

Options and strategies are bought or sold; swaps take their direction from pay/receive fixed. The price shows our-side PV, the premium (bp of notional, per 100 for bond options, or the par rate for swaps), delta per bp, curve DV01, vega per vol point and theta per day.

A **Bermudan** swaption can be exercised on every date of a schedule, not just one expiry. Choose **Bermudan annual** or **Bermudan semi**: **Non-call** is the first exercise date and **Tenor after** runs from it to the final maturity, so 2 and 8 make a "10nc2". It is priced on a Hull-White tree calibrated to the first-date European at your vol; the price includes the value of choosing the best date. See [Bermudan swaptions](/veta-trading-platform/platform/rates-bermudan/).

![Rates Book ticket pricing a 10nc2 Bermudan swaption](/veta-trading-platform/screenshots/05p-rates-book-bermudan.png)

Tick **Delta hedge** to book a par swap alongside an option. It is sized to cancel the option's DV01: a forward-starting swap from expiry for swaptions and bond options, a spot swap for caps and floors. The hedge goes to the RATES-HEDGE book and is linked to its option.

Trades book to RATES-SWAPS (swaps) or RATES-VOL (options) unless you choose a book. Leave the counterparty blank for Street.

![Rates Book ticket with a priced payer swaption and its delta hedge](/veta-trading-platform/screenshots/05e-rates-book-ticket.png)

### Blotter

Every trade with its booking time, counterparty, book, premium and booked PV. Hedges show which option they hedge. **Cancel** takes a live trade out of positions; the record stays.

![Rates Book blotter](/veta-trading-platform/screenshots/05f-rates-book-blotter.png)

### Positions

Live trades re-marked on today's curve for the time since booking, with PV, P&L against the booked PV, delta, DV01, vega and theta. Totals are shown by book and overall. The view refreshes every 30 seconds.

![Rates Book positions by book](/veta-trading-platform/screenshots/05g-rates-book-positions.png)

### Post-trade

The **Post-trade** view follows each trade after booking. The tiles at the top count confirmations to affirm, swaps pending clearing, initial margin held at VETA-CCP and payments due. Each row shows the trade's confirmation status, clearing status (options are bilateral), next payment and state. Click a row to see its confirmation, the way it would be sent to the counterparty, and its event log. A trade booked on the ticket waits for **Affirm**; RFQ fills and hedges are affirmed when they are done.

Swaps are cleared at VETA-CCP as soon as they are booked, so they cannot be cancelled: book an opposite trade instead. When a swaption reaches expiry in the money it is exercised (into a new swap, or for cash), otherwise it expires; a Bermudan is decided on each of its dates, and the view shows its next exercise date; swaps mature at the end of their tenor. Admins can run this as of any date with **Run lifecycle as of**, for example to see a one-year swaption exercise today.

![Rates Book post-trade view with a confirmation](/veta-trading-platform/screenshots/05o-rates-book-post-trade.png)

Who can use it: desk roles can see the book; traders, sales and admins can book and cancel. Traders, sales and admins can affirm; only admins can run the lifecycle. See [Rates post-trade](/veta-trading-platform/platform/rates-post-trade/). External clients cannot see it. See [Rates book](/veta-trading-platform/platform/rates-book/) for how it works and its limits.

## Rates RFQ

The **Rates RFQ** panel (the last tab in the Orders group in FI Trading, or **Add Panel**) asks several dealers for a price at once, the way a rates desk works an order with the street. It has three views.

### Request

Pick the product and terms as on the Rates Book ticket, then:

- **Side**: Two-way keeps your direction to yourself, so dealers quote a fair two-way price. Buy or Sell shows it, and dealers shade their quotes against you.
- **Quote in**: how dealers quote. Premium is bp of notional (per 100 for bond options); Black vol and Normal vol are vols, normal vol in bp; swaps are quoted as the fixed rate. Normal vol is offered for swaptions only, and Bermudans and strategies are quoted in premium only.
- **Dealer panel**: one to five dealers. Each has its own width, speed, hit rate and last look (see below).
- **Quote for**: how long the RFQ stays open, 15 to 120 seconds.
- **Book the delta hedge on a fill**: books the hedge swap with the trade, as on the ticket.

![Rates RFQ request to five dealers](/veta-trading-platform/screenshots/05h-rates-rfq-request.png)

### My RFQs

Quotes arrive over a few seconds and refresh while the RFQ is open; the best bid and offer are in bold.

- **Lift** buys at a dealer's offer, **Hit** sells at its bid. A one-sided RFQ shows only its side.
- **Counter** names your level to one dealer. A dealer meets a counter within about 30% of its spread and turns down anything further; the desk answers by hand.
- **Pass** closes the RFQ with nothing done. An RFQ left alone expires.

Dealers have a last look: a dealer may turn down a hit or lift, and always does if its quote is more than six seconds old. It then re-quotes and you can try again. On a fill the other dealers are told they were done away, and the panel shows the cover (the next-best level on your side) and the trade ids booked into the Rates Book, against the dealer as counterparty.

![Live quotes from five dealers](/veta-trading-platform/screenshots/05i-rates-rfq-quotes.png)

### Desk

Traders, sales and admins see client RFQs that include the VETA desk. The desk sees only its own quote; it is told the outcome but not who won or at what, unless it won. Enter a bid and offer (seeded around the reference mid) and **Quote**, or **Decline**; re-quoting replaces the quote. If the client counters, **Accept** or **Reject** it. When the desk wins, the trade books the other side of the client's, with the client as counterparty and the hedge if **Hedge** was ticked.

![The desk quoting a client RFQ](/veta-trading-platform/screenshots/05j-rates-rfq-desk.png)

| Dealer | Width | Quotes | Last look |
|---|---|---|---|
| Northbridge Markets | tightest | 97% | 2% |
| Calder & Wynn | standard | 95% | 3% |
| Meridian Rates | tight | 92% | 4% |
| Harbour Point Securities | wide | 90% | 5% |
| Fenwick Capital | widest | 85% | 8% |

The dealers are simulated, and fictional. Who can use it: every desk role can see its own RFQs; traders, sales, admins and external clients can send them; external clients see only their own and can include the VETA desk on their panel. See [Rates RFQ](/veta-trading-platform/platform/rates-rfq/) for how it works.

## Desk Chat

The **Desk Chat** panel (the last tab in the Orders group in FI Trading, or **Add Panel**) is where traders, sales and clients talk. Every message is recorded for compliance and cannot be edited or deleted.

### Chats

Conversations are listed newest first. A green dot means someone else in the conversation is online, and the blue badge counts unread messages. Pick one to read and reply; **Seen by** under the last message shows who has read it.

- Type a price as you would say it, for example `1y5y payer 100m vs 4.00?` or `SONIA 5y swap 50m`. If the chat recognises it, a **Request price** card appears; pressing it sends an RFQ for that product to the dealers. A line in the conversation then names the RFQ.
- Traders, sales and desk heads can press **Axe** to post what the desk wants to do: a product, **We buy** or **We sell**, and an optional size, level and note. Clients see it as a card with **Ask for a price**.

![A group conversation with a client: a price request, the RFQ it sent and an axe](/veta-trading-platform/screenshots/05k-desk-chat.png)

![Posting an axe](/veta-trading-platform/screenshots/05l-desk-chat-axe.png)

### New chat

Tick one person for a 1:1, or several (or give a name) for a group. Clients see only the desk and cannot start a conversation with other clients.

![Starting a group with a client](/veta-trading-platform/screenshots/05m-desk-chat-new.png)

### RFQ chat

A client RFQ that includes the VETA desk has its own chat. The client sees it under the RFQ in **My RFQs**; on the desk, press **Chat with client** on the RFQ.

### Compliance

Compliance and admin users get a third view. It searches every conversation, exports the result as CSV and checks that no message has been altered (**Verify chain**).

![Searching the record and verifying the chain](/veta-trading-platform/screenshots/05n-desk-chat-compliance.png)

Who can use it: every role. See [Desk chat](/veta-trading-platform/platform/desk-chat/) for how the record is kept.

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
