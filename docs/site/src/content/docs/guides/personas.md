---
title: Demo Personas
description: Seeded users, their desks, trading styles, and access levels.
---

Every trader is modelled on a real-world desk: one primary desk, one trading style. Cross-asset-class traders are not modelled, because regulatory segregation and product specialisation make them unrealistic. Multi-desk oversight is represented through the separate `desk-head` role, which has read-only cross-desk access.

Each persona signs in to a different default workspace. The four main workspace types:

## Trader workspace

Used by high-touch equity traders: alice, james, amelia.

![Trader workspace](/veta-trading-platform/screenshots/01-trading-dashboard.png)

## Algo workspace

Used by low-touch and algo traders: bob, sofia, dave, iris, omar.

![Algo workspace](/veta-trading-platform/screenshots/04-algo-workspace.png)

## Fixed-income workspace

Used by FI voice traders: carol, henry.

![Fixed-income workspace](/veta-trading-platform/screenshots/05-fixed-income.png)

## Options workspace

Used by derivatives high-touch traders: grace, priya.

![Options workspace](/veta-trading-platform/screenshots/06-option-pricing.png)

## Equity cash traders

| User       | Style      | Purpose                                                     |
| --- | --- | --- |
| **alice**  | High touch | Canonical high-touch trader: manual ticket, click-to-submit |
| **bob**    | Low touch  | Canonical low-touch trader: VWAP/POV/TWAP algo flow         |
| **james**  | High touch | Senior: large tickets, dark pool access, ICEBERG/SNIPER     |
| **sofia**  | Low touch  | Junior trainee: 1k share cap, LIMIT/TWAP only               |
| **dave**   | Low touch  | Junior trainee: tight limits                                |
| **iris**   | Low touch  | Algo trader, pairs with Bob for multi-user demos            |
| **amelia** | High touch | Mid-cap UK equities, manual execution                       |

## Equity derivatives traders

| User      | Style             | Purpose                                  |
| --- | --- | --- |
| **grace** | Derivs high touch | Manual options with vol surface + greeks |
| **priya** | Derivs high touch | Structured payoffs, volatility arb       |
| **omar**  | Derivs low touch  | Vol-targeting algo strategies            |

## Fixed income traders

| User      | Desk      | Style    | Purpose                                      |
| --- | --- | --- | --- |
| **carol** | FI govies | FI voice | Canonical: RFQ, yield curve, duration ladder |
| **henry** | FI credit | FI voice | Credit RFQs via sales workbench              |

## FX traders

| User     | Style         | Purpose                                 |
| --- | --- | --- |
| **luca** | FX electronic | High-notional cash FX with dark pool    |
| **yuki** | High touch    | FX desk: manual EUR/USD, USD/JPY quotes |

## Commodities traders

| User       | Style             | Purpose                       |
| --- | --- | --- |
| **rajesh** | Commodities voice | Oil, metals, agriculture RFQs |

## Oversight and support roles

| User           | Role         | Purpose                                                                   |
| --- | --- | --- |
| **frank**      | Desk head    | Read-only oversight across equity cash, equity derivs, and FI rates       |
| **maya**       | Risk manager | Sets VaR/notional limits, halts trading on breach (read-only book access) |
| **compliance** | Compliance   | Read-only audit, session replay, trade review                             |
| **admin**      | Mission Control | Mission Control, load test, LLM subsystem, RBAC                           |

## Trading style enforcement

Trading style is enforced at the panel level:

- **Low-touch traders** cannot open the manual Order Ticket; they use the Algo Monitor workspace.
- **High-touch traders** cannot open the Algo Monitor; they use the Trading workspace.
- **FI voice traders** see yield curve, duration ladder, and spread analysis panels that equity traders do not.
- **Derivatives traders** see vol surface, greeks, option pricing, and scenario matrix panels.
- **Default workspaces** follow the style: high-touch lands on Trading, low-touch on Algo, FI voice on FI Trading, derivatives on Options.

The default demo passcode is `veta-dev-passcode` (configurable via `OAUTH2_SHARED_SECRET`).

## Synthetic trader accounts

Nine `synthetic-trader-*` accounts with `role='trader'` generate realistic order flow during market hours so the platform has something to trade against without a human at the keyboard. Eight of them are the desk accounts, one per desk, each run by its own `synthetic-trader` container. The ninth, `synthetic-trader-1`, is the default account used when no desk is configured. These accounts are excluded from the `/personas` endpoint by prefix, so they never appear in the sign-in picker.

One synthetic account is deliberately visible. `synthetic-trader-1-viewer` has `role='viewer'` and appears in the picker as "Sam Whitaker (watch only)", so a person can watch the bot at work without being able to submit orders as it. The gateway and OMS already reject orders from the `viewer` role.

Each trader has a daily cap, set with `SYNTHETIC_TRADER_DAILY_NOTIONAL_CAP`. The default is $500,000. The equity high-touch trader has $5 million, because one of its share orders can be worth hundreds of thousands of dollars. The cap counts what has filled plus the unfilled part of orders still working. When an order expires, is cancelled or is rejected, its unfilled value is given back, so orders that never trade do not use up the day. The trader's count is kept in memory and starts again after a restart.

The OMS account limit (`max_daily_notional`) counts every order when it is placed, filled or not. The equity high-touch account has $15 million so that its own $5 million cap on filled value is the limit it normally reaches. The risk engine limits still apply.

Limit prices are set close to the market so that most orders trade. A buy is priced between 0.1% below and 0.3% above the mid price, and a sell between 0.1% above and 0.3% below. That keeps every order well inside the 2% fat-finger check. This applies to every desk's trader.

Each desk runs in its own container and is switched on with `SYNTHETIC_TRADER_<DESK>_ENABLED`. A desk that is not enabled does not connect to the gateway, request tokens or poll prices. It serves only its `/health` endpoint, so it costs almost no CPU while remaining visible in the service status view.

### Market hours

A trader only places orders while its desk's market is open. Equities and derivatives follow the US equity calendar, FX trades from Sunday 22:00 to Friday 22:00 UTC, and FI and commodities have their own calendars, including holidays. In pre-market and after-hours sessions a trader places about one order in ten, as limit orders only.

While its desk is closed, a trader pauses instead of waking up only to skip each tick. It logs `desk closed, pausing` once, with the time the desk next opens, and then sleeps until that time, rechecking at least once an hour. It also stops polling prices and stops refreshing its login token, because every refresh creates a session on the server. When the desk opens, it logs `desk open, resuming`, fetches prices and a fresh token, and carries on.

To let a trader trade at any hour in development, set `SYNTHETIC_TRADER_IGNORE_MARKET_HOURS=true`. It defaults to `false`, and one setting covers all desks.

## Display names

Every account has a realistic display name (migration `0048_real_trader_names`), so blotters, alerts and the persona picker never show an id. The synthetic traders keep their `synthetic-trader-*` ids and 🤖 avatar, and their display names are:

| Id | Display name |
|---|---|
| `synthetic-trader-equity-high-touch` | Marcus Webb |
| `synthetic-trader-equity-low-touch` | Hannah Kowalski |
| `synthetic-trader-fi-voice` | Tom Gallagher |
| `synthetic-trader-fx-electronic` | Ines Duarte |
| `synthetic-trader-fx-high-touch` | Daniel Osei |
| `synthetic-trader-derivatives-high-touch` | Chloe Laurent |
| `synthetic-trader-derivatives-low-touch` | Ravi Menon |
| `synthetic-trader-commodities-voice` | Erik Lindqvist |
| `synthetic-trader-1` | Sam Whitaker |
| `test-full-trader` (integration tests, not shown in the picker) | Felix Moreau |

Self-registration enforces the same rule (`display-name.ts`): a first and last name, letters only (accents, hyphens and apostrophes allowed), 3 to 60 characters, and different from the username.

The `admin` account ("Mission Control") appears in the picker only when `LOCAL_ADMIN_SIGN_IN=true`. Production leaves it off, so the public demo passcode can't open an admin session. Administrators reach Mission Control through single sign-on.
