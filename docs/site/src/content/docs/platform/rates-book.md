---
title: Rates book
description: How swaps, swaptions, caps, floors, bond options and option strategies are priced, booked and re-marked.
---

The rates book lets the rates desk price and book interest rate derivatives and see the risk of what it holds. It is phase 1 of the rates epic ([#1530](https://github.com/milesburton/veta-trading-platform/issues/1530)): product catalogue and booking. Multi-dealer RFQ ([Rates RFQ](../rates-rfq/)) and [post-trade](../rates-post-trade/) build on it.

## Where it runs

| Part | Where |
|---|---|
| Product catalogue, booking, blotter, positions | rfq service, `/rates/*` (`backend/src/rfq/rates-*.ts`) |
| Pricing models | analytics service: `/swap`, `/rate-option`, `/rate-option-strategy` |
| Storage | Postgres table `rfq.rates_trades` (migration 0043), one row per trade, term sheet in `data` |
| Gateway | `/api/gateway/rates/*` (`backend/src/gateway/routes/rates.ts`) |
| UI | Rates Book panel (`frontend/src/components/RatesBookPanel.tsx`) |

The rfq service does not import the pricing code. Services may not import each other's directories (see the service-boundaries test), so it calls the analytics service over HTTP. Analytics exits when idle and Docker restarts it, so the client retries a refused connection for about three seconds. Bad terms come back from analytics as a 400 with its message; an unreachable analytics service is a 502.

```mermaid
sequenceDiagram
    participant UI as Rates Book panel
    participant GW as Gateway
    participant RFQ as rfq service
    participant AN as analytics
    participant DB as rfq.rates_trades
    UI->>GW: POST /rates/trades (product, side, hedge)
    GW->>RFQ: same body, traderId set to the caller
    RFQ->>AN: /rate-option (or /swap, /rate-option-strategy)
    AN-->>RFQ: price and Greeks
    RFQ->>AN: /swap (par rate and DV01 for the hedge)
    RFQ->>DB: trade (and hedge)
    RFQ-->>UI: booked trades
```

## API

| Route | Who | What |
|---|---|---|
| `GET /rates/catalogue` | desk roles | indices with conventions, books, product types |
| `POST /rates/price` | desk roles | description, our-side mark and the delta hedge on offer; books nothing |
| `POST /rates/trades` | trader, sales, admin | book a trade; `deltaHedge: true` books the hedge too |
| `GET /rates/trades` | desk roles | blotter; filter with `book`, `traderId`, `state`, `counterparty` |
| `GET /rates/trades/:id` | desk roles | one trade |
| `PUT /rates/trades/:id/cancel` | trader, sales, admin | cancel a live trade; a swap pending or cleared at VETA-CCP is a 409 (offset it instead) |
| `GET /rates/positions` | desk roles | live trades re-marked, totals and totals by book; filter with `book` |

Desk roles are every role except external clients. The gateway always books a trade to the caller: any `traderId` in the body is overwritten.

A product is one of:

```json
{ "type": "irs", "index": "SOFR",
  "swap": { "startYears": 0, "tenorYears": 5, "fixedRate": 0.04, "direction": "pay-fixed", "notional": 100000000 } }
{ "type": "option", "index": "SOFR", "settlement": "physical",
  "option": { "instrument": "swaption", "side": "payer", "expiryYears": 1, "tenorYears": 5, "strike": 0.04, "vol": 0.2, "notional": 100000000 } }
{ "type": "strategy", "index": "ESTR",
  "strategy": { "family": "capfloor", "strategy": "collar", "tenorYears": 5, "strike": 0.03, "vol": 0.25, "notional": 25000000 } }
```

Option and strategy terms are the analytics `/rate-option` and `/rate-option-strategy` requests, so a normal vol (`volType`) or a SABR `smile` can be passed too. A swaption can be Bermudan (`exercise: "bermudan"`): see [Bermudan swaptions](../rates-bermudan/).

## Swaps

`/swap` values a fixed-for-floating OIS off the Nelson-Siegel curve. The floating leg is DF(start) − DF(end); the fixed leg pays at the index's frequency (annual for all three indices). It returns the par rate, PV, annuity, DV01 (curve +1bp), PV01 (fixed rate +1bp) and theta (one day of roll-down).

## Booking

A trade stores its term sheet, side, description, counterparty, book, trader, booking time, booked PV (our side) and the premium as quoted. Ids are `RT` + the booking time in base 36 + a sequence, so they stay unique across restarts.

The delta hedge is a par swap that offsets the option's curve DV01: notional = |option DV01 ÷ DV01 of a unit par swap|, rounded to 1,000. Swaptions and bond options hedge with a swap starting at expiry over the underlying tenor; caps and floors with a spot swap over the cap's length. A hedge that rounds to zero is not booked.

## Positions

Each live trade is re-marked for the time since booking: expiries and forward starts come closer and tenors run down. P&L is today's mark less the booked PV.

## Limits

- **One static curve.** Every index prices off the same Nelson-Siegel curve and nothing moves it, so P&L is time decay and roll-down only. There is no basis between SOFR, SONIA and €STR, and no currency conversion: totals add USD, GBP and EUR as they stand.
- **Fixed vols.** Positions re-mark at the vol the trade was booked with.
- **Caps and floors re-mark per quarter.** The caplet strip is built on quarterly resets, so a cap's value only changes when a reset rolls off.
- **Lifecycle.** Exercise, expiry, maturity, confirmations, clearing and settlement are described in [Rates post-trade](../rates-post-trade/). Floating-rate fixings are not modelled.
- **Simulated trading.** Counterparties are free text; nothing leaves the platform.
