---
title: Bermudan swaptions
description: How Bermudan swaptions are specified, priced on a Hull-White tree, quoted, confirmed and exercised.
---

A Bermudan swaption can be exercised on any of a schedule of dates into a swap that ends on one fixed date: it is co-terminal. A typical callable-swap hedge is a "10nc2": no exercise for two years ("non-call 2"), then exercisable once a year into a swap ending ten years from today. Issue [#1553](https://github.com/milesburton/veta-trading-platform/issues/1553), a follow-up to the rates epic [#1530](https://github.com/milesburton/veta-trading-platform/issues/1530).

## Terms

A Bermudan is a swaption with two more fields on its terms:

```json
{ "type": "option", "index": "SOFR", "settlement": "physical",
  "option": { "instrument": "swaption", "side": "payer", "expiryYears": 2, "tenorYears": 8,
              "strike": 0.04, "vol": 0.2, "notional": 100000000,
              "exercise": "bermudan", "exerciseEveryYears": 1 } }
```

| Field | Meaning for a Bermudan |
|---|---|
| `expiryYears` | the first exercise date (the non-call period) |
| `tenorYears` | from the first exercise date to the final maturity, so maturity = expiry + tenor |
| `exerciseEveryYears` | `1` (annual, the default) or `0.5` (semi-annual) |
| `vol` | the vol of the first-date European swaption (expiry × tenor), Black or normal |

The exercise dates run from the first date in steps of the frequency, up to but not including the maturity. The example above has dates at 2, 3, …, 9 years. It is described the market's way: "USD SOFR 10nc2 payer Bermudan (annual) swaption, 4.00% strike, physical, 100m". American exercise is not offered.

## Pricing

The analytics `/rate-option` endpoint prices a Bermudan when `exercise` is `bermudan` (`backend/src/analytics/bermudan.ts`). Black and Bachelier have no answer for an early-exercise option, so it uses a short-rate model.

1. **Hull-White one-factor trinomial tree** (Hull and White, 1994), fitted step by step to today's discount curve, so it reprices every zero-coupon bond. Mean reversion is fixed at 3% a year, a common desk default. The tree steps monthly. A short first step puts the first exercise date and every later fixed-leg date exactly on the tree, so the price moves smoothly from day to day.
2. **Calibration.** The short-rate vol is solved (Illinois regula falsi) so that the tree's first-date European swaption equals its Black or Bachelier price at the quoted vol, smile included.
3. **Rollback.** Each node carries the co-terminal swap's fixed leg plus principal and the option. On an exercise date the holder takes the larger of holding on and exercising into the remaining swap (payer: 1 − fixed leg and principal; receiver: the reverse).

The response adds a `bermudan` block: the exercise dates, the first-date European price, the **switch premium** (Bermudan less that European), the calibrated short-rate vol and the mean reversion. On the platform's curve a 10nc2 payer at 4% with 20% vol is worth about 6.15m per 100m. The first European is about 5.03m, so the right to choose the date is worth about 1.1m.

**Greeks** are by revaluation, each with the tree recalibrated:

- delta is the curve DV01, since there is no single forward;
- gamma is the change in DV01 for a further 1bp;
- vega is per vol point (or 1bp of normal vol);
- theta is one day of every date coming closer.

There is no equivalent vol, since the price is not a single Black option. A full price with Greeks takes about 0.2s.

## Quoting and booking

- **Ticket and RFQ.** Pick **Bermudan annual** or **Bermudan semi** on a swaption. The expiry and tenor fields become **Non-call** and **Tenor after**.
- **Premium only.** Bermudan RFQs are quoted in premium (bp of notional), as they are in the market. There is no single vol to quote, so the Black and normal vol bases are refused.
- **Delta hedge.** A par swap from the first exercise date to maturity, sized to the Bermudan's DV01.
- **Confirmation.** Lists every exercise date, then the underlying as an OIS "from exercise to" the maturity date (co-terminal).

## Lifecycle

The [lifecycle sweep](../rates-post-trade/#lifecycle) decides each exercise date in turn:

| On an exercise date | Outcome |
|---|---|
| The swap from that date to maturity is worth more to the holder than the Bermudan with only the later dates | **Exercised**: physical into the co-terminal swap (booked at the exercise date and cleared), or cash at its value, paid at spot |
| Otherwise, with dates still to come | **Held**: an `exercise-decision` event records both values; the trade stays live |
| Otherwise, on the last date | **Expired** |

Ageing works the same way: once a date has passed, the next one becomes the expiry and the tenor shrinks to keep the maturity. A run of the lifecycle "as of" a date years away decides every date on the way. The Post-trade view shows a live Bermudan's next exercise date.

## Limits

- **One static curve and fixed mean reversion.** The tree is calibrated to one European, the first co-terminal, and not to the whole co-terminal strip. The later Europeans are implied by the model, not the market.
- **Exercise decisions on today's curve.** Nothing moves the curve, so each decision compares values on the same curve the trade was booked on, just later in time.
- **Dates in 365-day years.** Exercise times are booking time plus whole years of 365 days. The confirmation shows calendar dates in whole months, so they can differ by a day around leap years.
- **No notice period.** Exercise takes effect on the exercise date itself, with no notification lag.
