# VETA Trading Platform

> **Overall:** [![VETA test coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/overall-coverage.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) across the backend and frontend.

| Domain | Check | Result |
| :--- | :--- | :--- |
| Project | License | [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) |
| Delivery | Continuous integration | [![CI](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Delivery | Container build | [![Docker build](https://img.shields.io/github/actions/workflow/status/milesburton/veta-trading-platform/ci.yml?branch=main&label=docker%20build&logo=docker)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Delivery | Documentation | [![Docs Pages](https://github.com/milesburton/veta-trading-platform/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/milesburton/veta-trading-platform/actions/workflows/pages.yml) |
| Delivery | Release automation | [![Release Please](https://github.com/milesburton/veta-trading-platform/actions/workflows/release-please.yml/badge.svg?branch=main)](https://github.com/milesburton/veta-trading-platform/actions/workflows/release-please.yml) |
| Tests | Backend unit | [![Backend unit tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/backend-tests.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Tests | Frontend unit | [![Frontend unit tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/frontend-tests.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Tests | Integration | [![Integration tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/integration-tests.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Tests | Smoke | [![Smoke tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/smoke-tests.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Tests | End-to-end | [![E2E tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/e2e-tests.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Coverage | Backend | [![Backend coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/backend-coverage.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Coverage | Frontend | [![Frontend coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/frontend-coverage.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Coverage | Combined | [![Combined coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/milesburton/veta-trading-platform/main/docs/badges/combined-coverage.json)](https://github.com/milesburton/veta-trading-platform/actions/workflows/ci.yml) |
| Performance | k6 load tests | [![k6 load tests](https://img.shields.io/badge/k6%20load%20tests-nightly-blue?logo=k6)](https://milesburton.github.io/veta-trading-platform/development/testing/k6-load-testing/) |

A simulation-first equities and fixed-income trading platform for paper trading and market-structure analysis. Built around realistic desk segregation, nine execution algorithms, and a pre-trade risk engine that gates every order.

<p align="center">
  <a href="https://milesburton.github.io/veta-trading-platform/"><strong>Documentation</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://veta.mnetcs.com/">Live demo</a>
  &nbsp;&middot;&nbsp;
  <a href="https://milesburton.github.io/veta-trading-platform/guides/quick-start/">Quick start</a>
  &nbsp;&middot;&nbsp;
  <a href="https://veta.mnetcs.com/grafana/">Grafana</a>
</p>

<p align="center">
  <a href="https://milesburton.github.io/veta-trading-platform/platform/screenshots/">
    <img src="docs/screenshots/01-trading-dashboard.png" alt="Trader workspace" width="48%" />
    <img src="docs/screenshots/04-algo-workspace.png" alt="Algo workspace" width="48%" />
  </a>
  <br />
  <a href="https://milesburton.github.io/veta-trading-platform/platform/screenshots/">
    <img src="docs/screenshots/05-fixed-income.png" alt="Fixed-income workspace" width="48%" />
    <img src="docs/screenshots/06-option-pricing.png" alt="Options workspace" width="48%" />
  </a>
</p>

<p align="center"><sub>Screenshots are regenerated by Playwright on every push to <code>main</code>. See the <a href="https://milesburton.github.io/veta-trading-platform/platform/screenshots/">full gallery</a>.</sub></p>

## Documentation

Full documentation is at **[milesburton.github.io/veta-trading-platform](https://milesburton.github.io/veta-trading-platform/)**, published on every merge to `main`.

The [Professional Standards](https://milesburton.github.io/veta-trading-platform/platform/professional-standards/) page lists what the platform implements to production-trading grade, what is partial, and what is still open.

## What is running

VETA is a full-stack simulation-first trading platform. The key services are:

| Service | Description |
| :--- | :--- |
| OMS | Order management — accepts, validates and routes orders |
| EMS | Execution management — routes child orders to venues and fills |
| Risk engine | Pre-trade checks: fat-finger, market hours, duplicate, rate limit, concentration, P&L stop |
| Market simulator | GBM price engine for 500+ equities, FX, commodities and bonds |
| Journal | Immutable fill log, order progress, trade reconstruction |
| Synthetic trader | Multi-desk algo trader: equity, FX, commodities, fixed income |
| CCP | Central counterparty simulation — net settlement, T+1 US equity |
| Gateway | Authenticated API gateway (Traefik + self-hosted OIDC) |
| LLM quick-trade | Natural-language order entry powered by Ollama (Qwen) |
| Market calendar | Per-venue session hours, 2027 holidays, warning UI |
| Grafana / Prometheus | Resource and trade metrics; host-level cadvisor collector |

**Algorithms:** TWAP, VWAP, POV, Limit, Iceberg, Momentum, Arrival Price, IS, Sniper.

**Resting orders (ADR 0018):** passive child orders now emit done records (`EMS_CHILD_DONE_EVENTS`, phase 0 merged); algos respect done records so they don't over-send while a child is resting (phase 1). Full resting-book simulation behind `EMS_RESTING_ORDERS` flag is in progress.

## Running locally

```bash
# Start all services
docker compose up -d

# Or individual stacks
docker compose up -d market-sim oms ems risk-engine journal gateway
```

The gateway is exposed on port 443 (step-ca TLS). See the [quick start guide](https://milesburton.github.io/veta-trading-platform/guides/quick-start/) for first-run setup including the CA root certificate.

## Tests

```bash
# Backend unit tests (Vitest)
npm run test:backend

# Frontend unit tests
cd frontend && npm run test:unit -- --run

# Full suite (backend + frontend)
npm test

# Integration tests (requires Docker)
RUN_TESTCONTAINERS=1 DOCKER_HOST=unix:///var/run/docker.sock \
  TESTCONTAINERS_RYUK_DISABLED=true npx vp test run --project integration
```

## Lint, format, typecheck

```bash
npm run lint        # oxlint + biome
npm run format      # oxlint formatter — always run with -c .oxfmtrc.json
npm run typecheck   # tsc strict
```

## Discord log and feedback

[Join the Discord](https://discord.gg/tSGgsKnz) for release notes, the platform alerts feed, and bug submission.
