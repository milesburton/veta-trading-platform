---
title: Rates post-trade
description: Confirmations, clearing swaps at VETA-CCP, exercise and expiry, maturity and settlement for the rates book.
---

Post-trade is phase 4 of the rates epic ([#1530](https://github.com/milesburton/veta-trading-platform/issues/1530), [#1550](https://github.com/milesburton/veta-trading-platform/issues/1550)). It follows a rates trade from booking to the end of its life: it is confirmed, a swap is cleared, an option is exercised or expires, a swap matures, and premiums and cash amounts are paid.

## Where it runs

| Part | Where |
|---|---|
| Post-trade state and confirmations | rfq service (`backend/src/rfq/rates-post-trade.ts`, `rates-confirmation.ts`) |
| Lifecycle sweep | rfq service (`backend/src/rfq/rates-lifecycle.ts`), every 60 s and on demand |
| Clearing messages | rfq service (`backend/src/rfq/rates-clearing.ts`) and CCP (`backend/src/ccp/swap-clearing.ts`) |
| Storage | the trade's row in `rfq.rates_trades`: post-trade fields sit in the JSONB term sheet, so no migration |
| UI | Rates Book panel, **Post-trade** view (`frontend/src/components/rates-book/RatesPostTrade.tsx`) |

Every trade booked after this release carries `confirmation`, `settlements` and `events`; swaps also carry `clearing`. Older trades have none of these fields, and the UI and confirmation text treat them as not set.

## Confirmations

| How the trade was done | Confirmation |
|---|---|
| RFQ fill, delta hedge, swap from a physical exercise | `affirmed` on execution: the electronic record is the affirmation |
| Booked on the ticket | `issued`, waiting for someone on the desk to affirm it |

`GET /rates/trades/:id/confirmation` returns the status and a plain-text confirmation in the shape of an ISDA confirmation: parties, trade and effective dates, notional, fixed rate payer and fixed rate, floating rate option, option terms, premium and payment date, clearing and documentation (2021 ISDA Interest Rate Derivatives Definitions). `PUT /rates/trades/:id/confirmation/affirm` affirms it; the gateway records the caller as the affirming user, and a second affirmation is a 409.

## Clearing at VETA-CCP

Swaps are cleared; options stay bilateral (uncleared, under an ISDA Master Agreement and CSA), as they mostly are in the market.

```mermaid
sequenceDiagram
    participant RFQ as rfq service
    participant K as Redpanda
    participant CCP as CCP service
    RFQ->>K: rates.clearing.submit (swap, DV01, PV)
    K->>CCP: submission
    CCP->>CCP: check, novate, IM = |DV01| x 50bp
    CCP->>K: ccp.novation, ccp.margin (initial)
    CCP->>K: rates.clearing.result (cleared, CCP trade id, IM)
    K->>RFQ: result recorded on the trade
    Note over RFQ,CCP: at maturity
    RFQ->>K: rates.clearing.terminate
    CCP->>K: ccp.margin (release), rates.clearing.result (terminated)
```

- **Submission.** Each new swap is submitted as soon as it is booked, with its DV01 and PV priced that moment. A swap still pending after 60 s is submitted again; the CCP answers a resubmission of a cleared swap with the same result and posts no more margin.
- **Initial margin.** A 50bp parallel stress of the swap's DV01 (`computeSwapInitialMargin` in `margin-math.ts`). It is posted to the trader's CCP margin account and released when the swap matures.
- **Rejection.** A submission without a trade id, user, positive notional or DV01 is rejected with the reason, which is shown on the trade.
- **No cancelling.** A swap that is pending or cleared cannot be cancelled (409). As at a real CCP, the way out is an opposite trade.

The CCP lists cleared swaps at `GET /ccp/swaps?userId=` and counts live ones in `/ccp/stats` (`clearedSwaps`).

## Lifecycle

The sweep runs every 60 s and handles every trade whose term has ended. An admin can also run it as of the end of any day (`POST /rates/lifecycle/run` with `{ "asOf": "YYYY-MM-DD" }`), which is how a demo reaches an expiry a year away.

| Trade | At the end of its term |
|---|---|
| Swaption, in the money for its holder | **Exercised.** Physical: a new swap is booked at the strike over the underlying tenor (pay fixed for a payer's holder), affirmed and sent for clearing. Cash: the intrinsic value is due at spot (two business days). |
| Swaption, out of the money | **Expired**, worthless. |
| Bermudan swaption | Decided on **each exercise date**: exercised when the co-terminal swap is worth more than keeping the later dates, otherwise held (an `exercise-decision` event) until the last date, then expired. See [Bermudan swaptions](../rates-bermudan/). |
| Cap, floor, bond option, strategy | **Expired** at the end of its term. Caplet fixings and payments are not modelled. |
| Swap | **Matured**; a cleared swap is terminated at the CCP and its margin released. |

"In the money" is decided by repricing the option at expiry: the holder exercises when it is worth more than zero. Intrinsic is recorded on our side, so a sold option the client exercises shows a negative amount.

Settlements are paid on their pay date: the option premium at spot after booking (paid when we buy, received when we sell), and a cash exercise amount at spot after expiry. A cancelled trade's pending payments are dropped.

Every step is written to the trade's event log (booked, affirmed, clearing, exercised, expired, matured, settlement, cancelled).

## API

| Route | Who | What |
|---|---|---|
| `GET /rates/trades/:id/confirmation` | desk roles | status and confirmation text |
| `PUT /rates/trades/:id/confirmation/affirm` | trader, sales, admin | affirm an issued confirmation |
| `POST /rates/lifecycle/run` | admin | run the lifecycle as of a date (end of that day, UTC), or now; returns what changed (`exercised`, `expired`, `matured`, `settled`, `booked`, `resubmitted`, and `held` for Bermudans not exercised on a date) |

## Limits

- **Weekends only.** Business days skip Saturdays and Sundays; currency holiday calendars are not applied.
- **No fixings.** Floating legs and caplets are not fixed or paid; only premiums and cash exercise amounts settle.
- **Whole-year terms.** End dates are booking time plus tenor in 365-day years, and the confirmation shows dates in whole months.
- **In-memory CCP.** The CCP keeps cleared swaps in memory, so a CCP restart forgets them; resubmission of pending swaps recovers new trades, but swaps already cleared are not resubmitted.
- **Simulated.** VETA-CCP is the platform's own CCP; nothing leaves the platform.
