# VETA Trading Platform — Claude / Agent conventions

This file supplements [REPO_STANDARDS.md](../REPO_STANDARDS.md). Read that first
for the stack-agnostic baseline; this file covers VETA-specific detail and
deviations.

---

## Stack

Node/TypeScript monorepo. Key directories:

| Path | What lives there |
|---|---|
| `backend/src/<service>/` | One directory per microservice |
| `frontend/src/` | React 18 + Vite SPA (Preact Signals for local state, Redux/RTK Query for shared/remote) |
| `docs/site/` | Astro docs site with generated reference pages |
| `.github/workflows/` | CI — build, lint, test, CodeQL, release, E2E |

Runtime: Redpanda (Kafka-compatible) for inter-service messaging. Each service
consumes and/or produces typed topics defined in `backend/src/types/`.

---

## Toolchain — not plain Vite/Vitest

This repo uses the **voidzero (`vp`) toolchain** in place of plain Vite and
Vitest. Always invoke it via the project's local install:

```bash
# Format (backend)
npx vp fmt -c .oxfmtrc.json <files>

# Format (frontend)
npx vp fmt -c frontend/.oxfmtrc.json <files>

# Lint (backend)
npx oxlint --config .oxlintrc.json backend/src/

# Lint (frontend)
npx oxlint --config frontend/.oxlintrc.json frontend/src/

# Frontend tests
cd frontend && ./node_modules/.bin/vp test run

# Backend tests
npm run test:backend
```

Do not use `vite`, `vitest`, or `eslint` directly — they are not installed.

---

## Node version — important

**CI runs Node 24. Local dev often runs Node 26.** The docs component graph
generator (`docs/site/scripts/generate-component-graph.mjs`) produces slightly
different output between versions, causing the "Verify no uncommitted changes"
CI step to fail.

**Rule:** after adding, removing, or renaming any frontend component, run:

```bash
cd docs/site && npm run generate
git add docs/site/src/data/frontend-component-dependencies.json \
        docs/site/src/content/docs/development/components/component-dependency-graph.mdx
```

Commit the result in the same PR. If the CI check fails on this, it is almost
always a stale component graph — re-run `generate` and push.

---

## Pre-commit hook (16 steps)

Hooks live in the tracked `.husky/` folder and run because `core.hooksPath` is `.husky` (set by
the root `prepare` script, or once by hand with `git config core.hooksPath .husky` after an
`--ignore-scripts` install). That works in every `git worktree`. Husky is not used: a value of
`.husky/_` is stale and makes worktrees skip the hooks silently.

The `.husky/pre-commit` script runs these checks in order and blocks the commit
on any failure:

1. Clean working directory check
2. Backend lint (oxlint — warnings allowed, errors block)
3. Backend format check (`vp fmt --check`)
4. Backend type-check (`tsc --noEmit`)
5. Backend unit tests (all `*.unit.test.ts`)
6. Frontend lint (oxlint + `vp fmt --check`)
7. Frontend type-check
8. Frontend unit tests (`vp test run`)
9. Integration tests (skipped if services offline)
10. Docs drift check (MDX `<Source line={n}>` refs must match actual line numbers)
11. Gateway role matrix snapshot check
12. Component dependency graph check
13. Fallow static analysis (advisory — prints findings but does not block)
14. Secret file check (blocks `.env`, credential files)
15. Internal network detail check
16. Final clean working directory assertion

The Fallow step (step 13) is **advisory locally** — findings are printed but
do not fail the commit. CI has a **hard gate** (exits non-zero on any finding);
check CI if Fallow output looks concerning.

**Test files.** Backend test files (`src/**/*.test.ts`) are listed as Fallow entry points, so
they are never reported as unused files. Both `.fallowrc.json` files carry an `overrides` entry
that downgrades the complexity rules (`complexity-cyclomatic`, `complexity-cognitive`,
`complexity-crap`) to `warn` for test paths (backend `src/**/*.test.ts`, `src/tests/**`,
`src/test-support/**`; frontend `src/**/__tests__/**`, `src/**/*.test.{ts,tsx}`, `tests/**`,
`tests-electron/**`).

The PR-diff audit uses a new-only gate, and it fails on any finding a PR introduces, warnings
included. That covers new unused files and new `fallow-ignore` suppressions ("added-suppression"
diff risk), so fix the cause instead of adding a marker. CRAP is estimated without coverage data,
so in production code any function with a cyclomatic complexity of 5 or more fails: split it into
smaller functions.

---

## Gateway role matrix

`backend/src/tests/fixtures/gateway-role-matrix.json` is a snapshot fixture
that records every gateway route and its allowed roles. The pre-commit hook
regenerates and diffs this automatically.

**When adding a new gateway route**, update the fixture manually or the snapshot
test will fail:

```json
"GET /market-data/signals": "all",
"POST /market-data/signals/refresh": ["admin"]
```

Pattern: `"all"` means any authenticated role; an array lists the exact allowed
roles. Admin-only operations (mutations, source management, kill-switch) must
use `["admin"]`.

---

## Docs regeneration triggers

Run `cd docs/site && npm run generate` and commit the output whenever you:

- Add or remove a frontend component
- Add a new backend service directory
- Add or change gateway routes (also updates RBAC reference)
- Add a database migration
- Change RBAC role definitions

The generate script updates: component dependency graph, service map, RBAC
reference, migration list, test inventory, build info.

---

## Testing patterns

**Backend** — use the `#veta/test` and `#veta/test-assert` path aliases:

```typescript
import { test } from "#veta/test";
import { assertEquals, assert } from "#veta/test-assert";
```

Pure logic targets ~80%+ unit test coverage. Strategy/algo entrypoints are
message-loop-only (no extractable pure logic) and are covered by integration
tests (testcontainers/Docker) in `*.tc.test.ts` files — these are skipped in
environments without Docker.

**Frontend** — Testing Library + Vitest via `vp test`. RTK Query hooks must be
mocked at the store level (not `globalThis.fetch`). Use `vi.mock("../../store/fooApi.ts", ...)`.

**Snapshot fixture tests** — `gateway-role-matrix.json` and several other
fixtures in `backend/src/tests/fixtures/` are snapshot-style. Update them
intentionally, never accidentally.

---

## Commit format

Conventional Commits, always with a scope:

```
feat(oms): add IOC order type
fix(gateway): restrict source CRUD to admin role
chore(docs): regenerate component graph
test(analytics): add unit tests for roundHalfEven
```

Always link the closing issue in the commit body or PR description:
`Closes #N` / `Fixes #N`.

---

## Key environment variables

See `.env.template` for the full list. Commonly referenced:

| Variable | Used by |
|---|---|
| `MARKET_SIM_URL` | Most backend services — WebSocket URL to market-sim |
| `NEWS_AGGREGATOR_PORT` | news-aggregator service port (default 5013) |
| `COMMIT_SHA` | Injected by CI; used in build-info generation |
| `FINNHUB_API_KEY` | market-data-adapters — optional, enables Finnhub earnings signals |
| `SEC_EDGAR_CONTACT_EMAIL` | market-data-adapters — required by SEC EDGAR User-Agent policy |

---

## Deviations from REPO_STANDARDS.md

| Standard | Deviation | Reason |
|---|---|---|
| ESLint | Uses oxlint + Fallow instead | Faster, enforces stricter functional-style rules (no-forEach, no-assign-in-expressions) |
| Plain Vitest | Uses `vp` (voidzero) toolchain | Provides oxfmt formatting integrated with the test runner |
| Secret scanning in CI | Pre-commit hook only (no gitleaks) | Tracked in #1389 — to be added |
| CLAUDE.md | This file | Was missing; added 2026-12-13 per #1390 |
