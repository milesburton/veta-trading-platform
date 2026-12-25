---
title: Rates RFQ
description: How a multi-dealer RFQ for rates products is quoted, traded, redacted and booked.
---

A rates RFQ asks a panel of dealers for two-way quotes on one rates product. The requester hits, lifts, counters or passes before it expires. A fill books into the [rates book](/veta-trading-platform/platform/rates-book/). This is phase 2 of the rates epic ([#1530](https://github.com/milesburton/veta-trading-platform/issues/1530)).

## Where it runs

| Part | Where |
|---|---|
| Engine (quotes, last look, counters, expiry, what each viewer sees) | `backend/src/rfq/rates-rfq.ts`, pure functions |
| Routes, reference mid, booking, one-second ticker | `backend/src/rfq/rates-rfq-desk.ts`, in the rfq service |
| Storage | Postgres table `rfq.rates_rfqs` (migration 0044), one row per RFQ |
| Gateway | `/api/gateway/rates/rfq*` (`backend/src/gateway/routes/rates.ts`) |
| UI | Rates RFQ panel (`frontend/src/components/RatesRfqPanel.tsx`) |

Live RFQs are held in memory and written to the table on every change. On start the service reloads any still quoting and ticks them on, so one that ran out during a restart expires at once.

```mermaid
sequenceDiagram
    participant UI as Requester
    participant GW as Gateway
    participant D as rfq service (desk)
    participant AN as analytics
    UI->>GW: POST /rates/rfq (product, basis, panel)
    GW->>D: same body, actorId and actorRole set to the caller
    D->>AN: price the product (reference mid)
    D-->>UI: RFQ, quotes PENDING
    loop every second
        D->>D: tick: drift the mid, dealers quote and re-quote
    end
    UI->>GW: POST /rates/rfq/:id/execute (dealer, side)
    GW->>D: actor stamped
    D->>D: last look
    D->>AN: price at the dealt level, size the hedge
    D-->>UI: EXECUTED, fill, cover, trade ids
```

## API

| Route | Who | What |
|---|---|---|
| `GET /rates/rfq/dealers` | everyone | the dealer panel and each dealer's profile |
| `POST /rates/rfq` | trader, sales, admin, external client | send an RFQ |
| `GET /rates/rfq` | everyone | RFQs the caller may see, newest first, at most 100 |
| `GET /rates/rfq/:id` | everyone | one RFQ, as the caller may see it |
| `POST /rates/rfq/:id/execute` | as `POST /rates/rfq` | `{ dealerId, side }`: lift (buy) or hit (sell) |
| `POST /rates/rfq/:id/counter` | as `POST /rates/rfq` | `{ dealerId, side, level }` |
| `POST /rates/rfq/:id/pass` | as `POST /rates/rfq` | close with nothing done |
| `POST /rates/rfq/:id/desk-quote` | trader, sales, admin | `{ bid, offer, hedge }` as the VETA desk |
| `POST /rates/rfq/:id/desk-decline` | trader, sales, admin | the desk declines |
| `POST /rates/rfq/:id/desk-counter` | trader, sales, admin | `{ accept }`: answer the client's counter |

The request body is `{ product, side?, basis, panel, ttlSeconds?, deltaHedge? }`. The product is as for the rates book. Leaving out `side` asks for a two-way. `ttlSeconds` runs from 15 to 120 (default 45). The gateway always sets `actorId` and `actorRole` from the session, in the body or the query, so a caller cannot act or look as someone else. A refused action (expired, a last-look rejection, a turned-down counter) is a 409 with `{ error, rfq }`.

## Quote basis

| Basis | Products | Unit | Reference mid | Standard width |
|---|---|---|---|---|
| `rate` | swaps | % | par rate | 0.4bp |
| `premium` | options, strategies, Bermudan swaptions | bp of notional, per 100 for bond options | the premium | 3% of it, at least 0.5bp (0.05) |
| `black-vol` | European options | % vol | the Black vol | 0.5 vol |
| `normal-vol` | European swaptions | bp vol | the normal vol | 2bp vol |

Tickets over 100m quote wider: the width grows by a quarter for every 100m above that. A normal-vol RFQ on a swaption given in Black vol converts the vol at the same price, using analytics' `equivalentVol`. Cap strips have no single equivalent vol, so caps and floors quote on premium or Black vol only. Bermudan swaptions and strategies quote on premium only: neither is one Black option, so there is no single vol to quote ([Bermudan swaptions](../rates-bermudan/)).

The dealt level becomes the trade:

- On `rate`, the swap's fixed rate is the level and nothing is paid up front.
- On `premium`, the option is booked as is and the premium paid is level × notional.
- On a vol basis, the option is repriced at the dealt vol and that price is paid.

## Simulated dealers

| Dealer | Width (× standard) | Quotes | First quote | Re-quote | Last look |
|---|---|---|---|---|---|
| Northbridge Markets (NBM) | 0.8 | 97% | 0.6–2s | 2–4s | 2% |
| Calder & Wynn (CWY) | 1.0 | 95% | 0.8–2.5s | 2.5–5s | 3% |
| Meridian Rates (MRD) | 0.9 | 92% | 1–3s | 2–4.5s | 4% |
| Harbour Point Securities (HPS) | 1.2 | 90% | 1.5–4s | 3–6s | 5% |
| Fenwick Capital (FNW) | 1.4 | 85% | 2–5s | 3–6s | 8% |

All five are fictional. Each RFQ gives each dealer a random skew from −1 to 1, its axe. A dealer quotes around the mid moved by a quarter of a standard width times its skew. When the requester has shown a side, the quote also moves a tenth of a width against them. The mid drifts a little every second.

- **Last look:** a simulated dealer rejects a hit or lift when its quote is more than six seconds old, or by chance at its last-look rate. It then re-quotes at once.
- **Counters:** a simulated dealer accepts a counter within 30% of its spread from its own level. The VETA desk's quotes are firm and it answers counters by hand.

## What each viewer sees

| Viewer | Sees |
|---|---|
| Admin, or the requester | everything |
| Desk roles, on the firm's own RFQs | everything |
| An external client | only its own RFQs |
| The desk, on a client RFQ that names it | its own quote and events, and the state; the fill and cover only if it won |

A client RFQ without the desk on its panel is not shown to the desk at all. The firm's own RFQs cannot include the desk.

## Booking

- **The firm's own RFQ:** the requester books its side against the winning dealer, with the hedge if asked.
- **A client RFQ won by the desk:** the trader who quoted books the other side against "Client <id>", with the hedge if that quote said so.
- **A client RFQ done away:** nothing is booked.

Trades carry `rfqId` and `tradedLevel` (for example `250.2 bp`). If booking fails the fill stands and the RFQ records a `BOOKING_FAILED` event.

## Limits

- The reference mid comes from the platform's one static curve and the vol on the request, so every dealer agrees on the mid. Only skew, width and drift set them apart.
- A desk quote does not move with the market and is not withdrawn on its own.
- Counters are one round: a dealer accepts or rejects, and does not counter back.
- There is no chat yet (phase 3) and no confirmation, allocation or lifecycle (phase 4).
