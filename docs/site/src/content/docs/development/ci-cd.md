---
title: CI/CD Pipeline
description: Every automated step in the deployment pipeline, from push to production.
sidebar:
  order: 2
---

Every push to any branch triggers the CI workflow. Pushes to `main` additionally trigger GitHub Pages and are picked up by the server's systemd `veta-auto-pull` timer (every 5 minutes) via the `:latest` Docker images pushed to GHCR. The entire pipeline runs in parallel where possible.

## Pipeline diagram

```mermaid
flowchart LR
  Push["Push (any branch)"]:::trigger

  Push --> Lint["lint-and-test<br/><i>~30s</i>"]:::test
  Push --> Frontend["frontend<br/><i>~70s</i>"]:::test

  Lint --> Integration["integration<br/><i>~10 min, 2 parallel groups</i>"]:::heavy

  Frontend --> Playwright["playwright-ui<br/><i>~5 min</i>"]:::parallel
  Frontend --> Screenshots["screenshots<br/><i>~1.5 min</i>"]:::parallel
  Frontend --> Electron["electron<br/><i>~6 min</i>"]:::parallel
  Frontend --> DockerBase["docker-base"]:::parallel

  DockerBase --> DockerMatrix["Service images<br/><i>matrix</i>"]:::parallel
  DockerMatrix --> DeployGate["deploy-gate<br/><i>compose + smoke</i>"]:::heavy
  DeployGate --> Publish["publish-latest<br/><i>main only</i>"]:::deploy

  Integration --> MainCheck{"branch = main?"}:::decision
  Playwright --> MainCheck
  DockerMatrix --> MainCheck

  MainCheck -- "yes" --> Pages["Deploy GitHub Pages"]:::deploy
  MainCheck -- "yes" --> Release["Release Please PR"]:::deploy
  MainCheck -- "yes" --> Badges["Commit badges &<br/>screenshots"]:::deploy

  classDef trigger fill:#0ea5e9,stroke:#0284c7,color:#fff
  classDef test fill:#22c55e,stroke:#16a34a,color:#000
  classDef heavy fill:#a78bfa,stroke:#8b5cf6,color:#000
  classDef parallel fill:#f59e0b,stroke:#d97706,color:#000
  classDef decision fill:#64748b,stroke:#475569,color:#fff
  classDef deploy fill:#f472b6,stroke:#ec4899,color:#000
```

Integration runs the testcontainers suites: service contracts, algo strategies, the intelligence pipeline, journal and market-data HTTP, and backend smoke. Playwright, screenshots, Electron, and Docker builds run in parallel with integration. They only wait on the frontend job, not the integration suite.

## Parallelisation

Playwright, screenshots, Electron, and Docker builds run **in parallel with** integration tests. They only depend on the frontend job (~70 seconds), not the integration suite. This saves around 10 to 12 minutes off the critical path.

GitHub Pro provides 20 concurrent jobs. We use up to 40 matrix slots (one Docker build per service image) but they queue efficiently.

## What each job does

### lint-and-test (~30 seconds)

- `npm run lint:backend`: backend lint (Oxlint)
- `npm run check`: type-check the service entry points
- `npm run test:coverage`: backend unit tests with lcov output
- Generates `docs/badges/backend-tests.json` with test count

### frontend (~70 seconds)

- `vp lint` and `vp fmt --check`: lint and format-check the frontend sources
- `tsc --noEmit`: type-check
- `npm run test:coverage`: frontend unit tests with v8 coverage
- Generates `docs/badges/frontend-tests.json` and `docs/badges/coverage.json`

### integration (~10 minutes)

- Runs on GitHub-hosted `ubuntu-latest` as a two-entry matrix that runs in parallel: `smoke-full` runs `backend/src/tests/smoke.full.tc.test.ts`, which is about half the total test time, and `suite` runs every other `.tc.test.ts` file
- Each entry gives every suite its own ephemeral Postgres, Redpanda and service set (see [Testcontainers](/veta-trading-platform/development/testing/testcontainers/)), with service coverage written to `coverage-tc`
- Retries up to three times, because the ephemeral broker occasionally misses its start-up health window; a genuine failure fails every attempt and fails the job
- On `main`, each entry uploads its raw coverage and test output, and `integration-report` merges them into one lcov report and generates `docs/badges/integration-tests.json` and `docs/badges/smoke-tests.json`

Public repositories get 4-core, 16 GB hosted runners, and the two entries share the same concurrency pool as the other hosted jobs, so the job no longer waits for a dedicated runner. Until 2026-11 it ran on a single self-hosted runner on the homelab box that also hosts production, and Dependabot and PR runs queued behind each other for hours. Because it runs on hosted runners and has no secrets, it also runs for pull requests from forks.

`backend/src/tests/smoke.full.tc.test.ts` sets its startup and test timeouts from a `TC_TIMEOUT_SCALE` env var (default `1`), and this job sets `TC_TIMEOUT_SCALE=3` for headroom when cold-starting 15 to 30 Node subprocesses per test group. See [Testcontainers integration tests](/development/testing/testcontainers/) for more on that variable.

### playwright-ui (sharded, target under 5 minutes wall-clock)

- Runs the full Playwright E2E suite in 2 parallel shards
- Installs Chromium once per shard
- Runs the E2E tests headless against Vite dev server
- GatewayMock provides deterministic backend responses
- Fails the job when any test fails. The test step pipes through `tee` with `pipefail`, because without it the exit code is that of `tee` and a failing suite reports success. That gap hid 92 failing tests until it was found
- A global setup loads the app once before the tests so the first test of a shard does not pay for the Vite compile
- Generates `docs/badges/e2e-tests.json`

### docker-services (~3 to 5 minutes per image, parallel)

- Builds one Docker image per service
- Pushes to GHCR (`ghcr.io/milesburton/veta-trading-platform/<service>:latest`)
- Matrix build: every image builds simultaneously, driven by a hardcoded `service`/`file` list in
  `ci.yml`, one entry per service, each pointing at that service's own `docker/<name>/Dockerfile`

Adding a new service means adding it to **this matrix**, not just `compose.yml`. A new
service wired into `compose.yml`/`package.json`/`supervisord.conf` but left out of this matrix
never gets an image built or published at all, which is silent in CI (nothing fails; the
matrix simply has one fewer entry than it should) and only surfaces on the server, where
`docker compose up -d` fails on that one missing image. Because compose brings the stack up
as a unit, that single failure aborts the **entire** deployment, not just the new service:
every other container is left in a `Created`-but-never-started state, even though their
images were built and published fine. This took the platform down for roughly 8 hours on
2026-08-11 (the `synthetic-trader` service shipped without a matrix entry); see
[Edge architecture](../../platform/edge-architecture/#offline-holding-page) for the related
gap it exposed in the offline holding page.

A **second**, separate requirement for a new service: it also needs an `image:` override in
`compose.prod.yml` (see [Server](#server) below), or the homelab tries to build it locally
from source instead of pulling the published image, which `docker compose up -d --no-build`
(what the server actually runs) refuses to do, failing with the same "No such image" error
even after the image is correctly published to GHCR. This compounded the same 2026-08-11
outage: the matrix fix alone published the image, but the platform stayed down until this
second gap was also found and fixed, because compose was still trying to build
`synthetic-trader` locally under its bare service name rather than pull the registry image.

### screenshots (~1.5 minutes, path-conditional)

- `Capture UI screenshots` (main only): runs `screenshots.spec.ts` against every dashboard workspace and persona, then commits any changed PNGs to `docs/screenshots/` with `[skip ci]`. These are the images the docs site and README embed.
- `Capture panel walkthrough screenshots` (main only): same idea, scoped to `docs/panel-walkthrough/screenshots/` for the panel-by-panel walkthrough docs.
- `PR screenshot diff` (pull requests that touch the frontend): runs the same capture on the PR, then compares each image with the one committed on the PR's base commit of `main`, pixel by pixel (`frontend/scripts/screenshot-diff.ts`). Fewer than 50 differing pixels counts as rendering noise. Changed images are pushed to the `pr-assets` branch under `pr-<number>/screenshots/<run id>/`, and the `📸 UI screenshots` comment shows each one inline as a before and after pair. If the push fails (Dependabot runs only get a read-only token), the comment lists the changed files instead. Nothing is committed to the PR branch. The capture freezes the browser clock and the mock gateway's clock and random numbers at 10 June 2026, 14:30 UTC, so two runs of the same code produce identical images.
- `PR visual anomalies`: a required, merge-gating check. Flags DOM overflow and axe-core accessibility violations across a set of scripted scenarios, posts its own comment, and fails when any finding is present. Distinct from the screenshot diff above.

Because of this, contributors do not need to attach screenshots to a PR by hand. A UI-affecting change gets one automatically. The known flake is the "fixed income workspace" scenario (`Compute Spreads` button in `screenshots.spec.ts`, timing out on a `TimeoutError: locator.click`); treat a lone failure there as unrelated to your change unless you touched that panel.

## Deployment on change

The production server is the only deployment target. The application is served at the deployment URL and Grafana via a secure tunnel from the edge server.

### Server

- systemd `veta-auto-pull.timer` polls `origin/main` every 5 minutes
- When a new SHA is detected, the server clones the repo, syncs `compose.yml` + overlays, runs `deploy.sh`
- `deploy.sh` runs `docker compose -f compose.yml -f compose.prod.yml [...] up -d --no-build`; GHCR images are pulled by the daemon, nothing is built from source on the server
- `compose.prod.yml` is the overlay that makes this work: every application service's block there sets `image: ghcr.io/.../<service>:latest` and `build: !reset null` (Compose's merge-key syntax for "explicitly clear the base file's `build:` directive"), overriding `compose.yml`'s own `build:` block. A service present in `compose.yml` but missing from `compose.prod.yml` keeps the base file's `build:` directive, and with `--no-build` in play that means `up -d` looks for a local image under the bare service name (e.g. `veta-<service>:latest`) instead of pulling from GHCR, and fails with `No such image` even once the real image is published
- Typical lag: around 5 minutes after Docker build completes
- `docker compose up -d` treats the whole stack as one unit: if any single image referenced
  in `compose.yml` is missing from GHCR, the entire command fails and every container it
  would otherwise have started or recreated is left alone, not just the one with the missing
  image. If services were already stopped or half-created from a prior failed attempt (see
  the [`docker-services` matrix note](#docker-services-3-to-5-minutes-per-image-parallel)
  above), they stay that way until a deploy with all images present succeeds

### GitHub Pages

- Triggers on changes to `docs/**`
- Builds the Astro + Starlight site (`npm run build` ~4 seconds)
- Copies screenshots into the build
- Deploys via `actions/deploy-pages@v4`

## Concurrency

Each workflow's `concurrency` block decides which runs can be cancelled:

| Workflow | Group | Cancels in-progress runs? |
| --- | --- | --- |
| CI on a pull request | workflow + PR branch | Yes: a new push replaces the superseded run |
| CI on `main` (push or dispatch) | workflow + commit SHA | Never |
| Post-deploy probe | commit SHA | Never |
| Deploy GitHub Pages | `pages` | No: deploys run one at a time |
| Load tests, market calendar check | one shared group | No |

Every commit on `main` gets its own full CI run. That includes release-please commits. Until
2026-12 `main` shared one group with `cancel-in-progress: true`, and merges land minutes apart.
In one sample, 8 of 10 `main` CI runs and 5 of 10 probe runs were cancelled. Auto-pull refuses to
deploy a SHA whose CI was cancelled (see [veta-auto-pull](/veta-trading-platform/platform/supporting/veta-auto-pull/#ci-gate)).

A shared group with `cancel-in-progress: false` would not fix this. GitHub keeps only one pending
run per group, so when a third run arrives it cancels the run that is still waiting. That is
acceptable for Pages, where only the newest docs matter. For CI it would still cancel commits.

Trade-offs of one group per commit on `main`:

- **More runner load.** Overlapping merges run their full pipelines at the same time and share
  the account's hosted-runner pool with PR runs.
- **Out-of-order publishing.** An older run can reach `Publish * :latest (gated)` after a newer
  one. Before it moves `:latest`, `scripts/latest-superseded.sh` reads the commit baked into
  `gateway:latest`. If that commit is newer, the job pushes only the `:<sha>` tags. `Build base
  image` does the same for `base:latest`. Runs that publish within seconds of each other can still
  interleave. If the check cannot work out the answer, it moves `:latest` as before.
- **Probe on a skipped commit.** Auto-pull deploys the head of `main`, so an older commit may never
  go live. Its probe run sees a descendant SHA on `/health`, logs a notice and skips the probe. The
  newer commit's run probes that deployment.
- **Badge commits race more often.** Badge pushes already retry and treat failure as non-fatal.

## Badge generation

Every CI run on `main` generates JSON badge files committed to `docs/badges/`:

| Badge | Source | Format |
| --- | --- | --- |
| Backend tests | `npm run test:coverage` output | `"230 passed"` |
| Frontend tests | `npm run test:coverage` output | `"797 passed"` |
| Integration tests | `npm run test:testcontainers` output | `"87 passed"` |
| Smoke tests | `smoke.tc.test.ts` + `smoke.full.tc.test.ts` run output | `"67 passed"` |
| E2E tests | Playwright output | `"89 passed"` |
| Coverage | `coverage-summary.json` | `"42.5%"` |

Badges are shields.io endpoint badges reading from the raw GitHub file URL.

## Merge gate

Branch protection on `main` requires the following CI checks to pass before a PR can merge:

- `Detect changed paths`
- `Lint, type-check, unit tests`
- `Frontend lint & type-check`
- `Playwright UI tests (1/2)`
- `Playwright UI tests (2/2)`
- `Docs build & lint`
- `PR visual anomalies`
- `Deploy gate (compose + smoke)` (required since 27 Dec 2026)

`Integration tests` is **not** in this list. It is path-conditional on `needs.changes.outputs.docker` like the deploy gate, so it skips on docs-only PRs, and a required check that is routinely `skipping` deadlocks merges. It still runs and reports on every PR that touches backend or Docker paths. `Deploy gate (compose + smoke)` is required. It skips when the Docker build jobs it needs are skipped (a PR that touches no Docker-relevant paths), and a skipped check run counts as passing, so a docs-only PR still merges. A check that never reports, such as a job in a workflow skipped by a path filter, would block. It was optional until 27 Dec 2026, when three PRs merged with it red (#1561, #1563). `publish-latest` also `needs` it, so a red gate on `main` still stops the image publish and the homelab deploy. Other path-conditional jobs (`Build base image`, `Capture UI screenshots`, `PR screenshot diff`, the per-service `Build *` matrix, the `Publish *` jobs) are excluded for the same underlying reason.

Path gating for the frontend-heavy required checks is done per step, not per job. `Frontend lint & type-check`, `Playwright UI tests` and `PR visual anomalies` always start and report a result, so their check names stay satisfied, but every step after checkout is guarded by `env.RUN_FRONTEND`, which is true on `main` or when the `frontend` filter in the `Detect changed paths` job matches (`frontend/**`, `shared/**`, the root `package*.json`, or `ci.yml`). A PR that touches neither, such as docs-only or backend-only changes, finishes these jobs in seconds. The private-IP scan in the frontend job is not guarded because it covers `docs/site/src/`. `PR screenshot diff` is not required, so it is skipped at job level instead.

Note that GitHub's native PR auto-merge (the `Merge when ready` toggle, distinct from this repo's own `trusted-automerge` workflow) waits for **every** check suite to reach a terminal state, required or not. A long-running or hung non-required job like `Integration tests` can still delay a native-auto-merge PR even though it isn't blocking the actual merge gate. If a PR needs to land immediately and every required check above is green, a plain `gh pr merge --squash` (no `--admin`) succeeds despite a pending or failing non-required check.

The full ruleset:

```bash
gh api repos/:owner/:repo/branches/main/protection --jq '.required_status_checks.contexts'
```

To update which checks are required, the same endpoint accepts a `PUT` with the new context list. There's a CODEOWNERS-style review gate too: `required_pull_request_reviews` requires one approval before merging, which `trusted-automerge` provides automatically.

## Run the CI checks locally

GitHub Actions is the source of truth for merge gates, but the same checks can be run from the workstation before pushing. The workflow is split across backend and frontend roots, so the local commands mirror that split:

```bash
# Backend checks
npm run lint:backend
npm run check
npm run test:backend

# Frontend checks
cd frontend
npm run lint
npm run typecheck
npm run test:coverage
npm run test:ui

# Cross-repo checks
cd ..
npm run fallow:audit
npm run fallow:health
npm run fallow:dead-code
npm run quality:git
```

If you want a closer approximation of the GitHub Actions runner itself, use a local workflow runner such as `act` and point it at `.github/workflows/ci.yml`. The repo does not require `act` for day-to-day development, so the script-based checks above are the supported baseline. `act` approximates the GitHub-hosted jobs, including `integration`, but not their exact CPU and network timing.

## Troubleshooting CI failures

### First check: is GitHub itself broken?

When CI suddenly regresses from steady-green to red across multiple unrelated PRs in a short window, **check GitHub's status before touching any code**. A green-to-red transition that hits jobs you didn't change is almost always an upstream incident, not a regression.

Every CI run starts with a `GitHub status (advisory)` job that hits `githubstatus.com`'s unresolved-incidents API. If anything is open, the job emits a yellow `::warning::` annotation visible at the top of the run summary. The job never blocks the merge; it exists purely to surface the upstream state.

To check manually:

```bash
curl -s https://www.githubstatus.com/api/v2/incidents/unresolved.json \
  | jq '.incidents[] | {name, status, impact, created_at}'
```

Things GitHub's status page reports as "operational" can still be silently degraded. Two specific symptoms map to specific incidents:

| Symptom | Likely incident |
| --- | --- |
| `Error response from daemon: Get "https://ghcr.io/v2/": denied: denied` on `docker login` | App installation token auth |
| `failed to fetch oauth token: denied: denied` inside `buildx` (pull or push) | App installation token auth |
| `Bad credentials` from `peter-evans/find-comment`, `dorny/paths-filter`, or other API-calling actions | App installation token auth |
| `fatal: could not read Username for 'https://github.com'` on `actions/checkout` for a `pull_request` event | App installation token auth, or a checkout wrapper stripping the implicit `token` input |

For all of these, **the right response is rerun**, not mitigation:

```bash
gh run rerun <run-id> --failed
```

Mitigations like retry wrappers, throttles, or version pins added under incident conditions tend to be wrong by the time the incident clears. We learned this in May 2026 after shipping four CI patches in a single afternoon chasing what turned out to be a GitHub auth incident; one of those patches (a `wretry.action` wrap around `actions/checkout`) actively broke PR-event auth and had to be reverted.

### When it really is us

If the status page is clean and the failures correlate with a specific PR or service, the failure is real. Common patterns:

- **One service consistently fails to build but others pass**: check that service's `Dockerfile` and the runtime dependencies in the root `package.json` or `frontend/package.json` haven't drifted.
- **`Detect changed paths` fails with a JSON parse error**: the `paths-filter` step never ran and `fromJSON(...)` saw an empty string. Check the preceding `actions/checkout` step.
- **`Deploy gate` Playwright test times out at 60s**: usually CI runner slowness, but check the trace artifact under `gate-diagnostics` for what state the page actually reached. Real backend regressions show up as Playwright passing but the test asserting wrong content; CI-load failures show the dashboard rendered but the test gave up.
- **`Publish *-algo :latest (gated)` fails after `Deploy gate` passed**: a GHCR push flake. Rerun. If it persists across reruns, check whether GHCR has the previous image tag (rare cache-state issue).
- **`Integration tests (...)` queues for a long time**: both entries run on GitHub-hosted runners, so a long queue means the account's hosted-job concurrency is saturated, usually by the per-service `Build *` and `Publish *` matrices of several runs at once. Superseded PR runs are cancelled automatically. Runs on `main` never are (see [Concurrency](#concurrency)).
- **`Post-deploy probe` is skipped with a warning**: the probe waits up to 40 minutes for the `Publish gateway :latest (gated)` job. It does not wait for the whole CI run, so a stuck `Integration tests` job does not affect it. If the publish job fails, is cancelled, or does not finish in time, the probe is skipped rather than failed.
- **`Integration tests` fails with a health-check or startup timeout that wasn't present before**: check whether the same step passes on a re-run before changing test code. Hosted runners vary a little in speed; `TC_TIMEOUT_SCALE` (see [Testcontainers integration tests](/development/testing/testcontainers/)) gives `smoke.full.tc.test.ts` headroom for that. A timeout that fails all three attempts is a real regression.
- **Does a failing `Integration tests` block publishing?** No. `Publish * :latest (gated)` waits only for the image builds and `Deploy gate (compose + smoke)`. Integration results are a signal: check a red run for a genuine regression before the next merge.

### Stuck check suites

The auto-merge waits on *all* check suites GitHub knows about, not just the required ones. If a third-party GitHub App is installed and stops reporting (e.g. expired token, the app was removed but the check_suite remained queued), every PR shows `mergeable_state: BLOCKED` indefinitely. Diagnose with:

```bash
gh api "repos/:owner/:repo/commits/$(gh pr view <N> --json headRefOid --jq .headRefOid)/check-suites" \
  --jq '.check_suites[] | {app: .app.name, status, conclusion}'
```

Anything `status: queued, conclusion: null` from an app you don't actively use is the blocker. Uninstall the app at `Settings, Integrations`, or remove it from the repository's installed apps, so the check suite stops blocking. Do not bypass branch protection with an admin merge; ask the repository owner first.

## Bot PAT for auto-merge

[`.github/workflows/trusted-automerge.yml`](https://github.com/milesburton/veta-trading-platform/blob/main/.github/workflows/trusted-automerge.yml) waits for the required checks, auto-approves, and enables squash auto-merge on every non-draft pull request from this repository that targets `main`, including Dependabot and release-please PRs. The `gh pr merge` step authenticates with a fine-grained personal access token stored as the `BOT_PAT` repo secret.

When a required check fails, [`scripts/automerge-wait.sh`](https://github.com/milesburton/veta-trading-platform/blob/main/scripts/automerge-wait.sh) opens an issue labelled `ci-failure` (one per PR; later failures add a comment), then re-runs the failed jobs. It re-runs at most twice. If the checks pass on a re-run it notes that on the issue and the PR is approved as usual; after the second failed re-run the job fails and the PR waits for a fix. Close the issue once the cause is fixed or confirmed as a flake. A new push starts the count again.

This matters because GitHub's built-in `GITHUB_TOKEN` has an anti-loop limitation: **commits made by `GITHUB_TOKEN` do not fire downstream `on: push` workflows**. Without a PAT, every bot-driven merge to `main` would land silently: no `ci.yml` run, no docker image build, and no auto-pull picks it up because the SHA-comparison still works but the new image never gets built. The PAT bypasses the limitation because it is a user credential, so the merge commit looks like a normal push.

The same secret is also used by [`ci.yml`](https://github.com/milesburton/veta-trading-platform/blob/main/.github/workflows/ci.yml) for the checkout step of every job that pushes back to `main` (coverage badges, screenshot captures). Those checkouts run on `push` events only; on `pull_request` events the workflow falls back to `GITHUB_TOKEN`, because PR runs never push and so never need the PAT. A dead `BOT_PAT` therefore breaks `push`-event checkout with `fatal: could not read Username for 'https://github.com'` while leaving `pull_request`-event runs green.

### What the PAT must allow

- Repository access: **this repo only**
- Permissions:
  - `Contents`: Read and write, required to create the merge commit and to check out in `push`-event badge jobs
  - `Pull requests`: Read and write, required to enable auto-merge
  - `Metadata`: Read-only, mandatory boilerplate
- Expiration: a no-expiry token avoids the silent annual breakage; if you set an expiry, put a reminder to rotate before it lapses.

### Symptoms of a broken PAT

A fine-grained PAT can fail for reasons that are not obvious from the token page:

- Auth errors appear in the auto-merge workflow run and in `push`-event `ci.yml` checkout steps, while `pull_request`-event CI stays green. The failure therefore looks like it only affects merges and badges.
- An auth failure is not always a permission failure. A token missing a required permission can surface the same error as an invalid value, so do not assume the value is dead just because authentication failed.
- The token page can look healthy (valid, no expiry) while the value stored in the secret is stale. Regenerating a fine-grained token mints a new value and invalidates the old one, but it does not update the secret. The secret keeps the previous value until you re-save it.
- To tell a stale value from a missing permission, regenerate the token and re-save the secret first (this clears the most common cause), then re-check the required permissions if the error persists.

### Rotating the PAT

When `BOT_PAT` is approaching expiry, or when the symptoms above appear:

1. GitHub, then Settings, Developer settings, Personal access tokens, Fine-grained tokens, open the token. Confirm the permissions match the list above before regenerating.
2. Regenerate the token (or generate a new one with the scopes above) and copy the new value. GitHub shows it once.
3. Repo, then Settings, Secrets and variables, Actions, click `BOT_PAT`, Update value, paste, save. Re-save even if the displayed token looks unchanged: the secret holds its own copy of the value, and that copy is what GitHub authenticates.
4. Paste the value with no trailing space or newline; stray whitespace causes auth to fail on its own.
5. No workflow change needed; the secret name stays the same.
6. Verify by re-running the last auto-merge workflow run and a `push`-event CI run; both should clear the auth errors.
7. Revoke any superseded token from the same fine-grained tokens page.

### Manual escape hatch

If the PAT is ever broken or revoked, [`ci.yml`](https://github.com/milesburton/veta-trading-platform/blob/main/.github/workflows/ci.yml) accepts `workflow_dispatch` so you can re-trigger CI on any commit without depending on the auto-merge:

```sh
gh workflow run ci.yml --ref main
```

## Release management

- **Release Please** auto-generates version bump PRs from conventional commits
- **Dependabot** opens one grouped npm version-update PR each Monday covering all dependency types, so CI runs once a week for routine updates instead of once per package. Security updates still arrive as individual PRs straight away. `vite-plus` gets its own PR because it bundles vitest, and `@vitest/coverage-v8` (ignored by Dependabot) must be moved to the matching version in the same PR. They are auto-merged by `trusted-automerge.yml` once the required checks pass, like any other PR from this repository
- **Changelog** auto-generated from commit messages
