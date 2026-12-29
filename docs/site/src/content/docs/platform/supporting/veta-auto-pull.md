---
title: veta-auto-pull (continuous deploy)
description: systemd timer that polls origin/main every 5 minutes and runs deploy.sh when a new commit lands. The server's continuous-deployment mechanism.
---

`veta-auto-pull` is the **continuous deployment** mechanism for the
production server. Every 5 minutes a systemd timer fires a script that:

1. Polls `origin/main` via `git ls-remote` (no full clone)
2. Compares the remote SHA against `state/last-deployed-sha`, and the
   registry digest of `gateway:latest` against `state/last-deployed-digest`
3. If either differs, waits until the commit's gated publish has
   finished (or, for a commit with no CI run or an unchanged SHA, until
   no CI run on main is queued or in progress), and until CI is green (see
   [CI gate](#ci-gate)), then clones main shallow and self-installs the latest
   `homelab-deploy.sh` over `/opt/stacks/veta/deploy.sh` and the latest
   `homelab-auto-pull.sh` over `/opt/stacks/veta/auto-pull.sh` (used from
   the next tick)
4. Runs `deploy.sh` which rsyncs compose files, loads secrets from
   [OpenBao](../openbao/) and runs `docker compose up -d` with
   healthcheck gating
5. On success, writes the new SHA to `state/last-deployed-sha` and the
   digest seen before the deploy to `state/last-deployed-digest`
6. On failure, leaves the file unchanged so the next tick retries

This replaced Watchtower in 2026-05 (Watchtower had a recreate-name
collision bug that left the platform half-deployed indefinitely).

## CI gate

Auto-pull deploys nothing unless main's CI is green:

- A commit with its own CI run deploys only when that run concluded
  `success`. While the run is going, the tick defers; if it failed, was
  cancelled or timed out, auto-pull refuses that SHA and logs
  `CI for <sha> concluded <state>, refusing to deploy this SHA` every tick.
- A commit with no CI run (`[skip ci]`), and an image-only redeploy (same
  SHA, new `:latest` digest), deploy only when the **latest completed** CI
  run on main concluded `success`. These carry no new images, so they would
  otherwise redeploy whatever images the last run left behind.

A red main therefore holds production on the last good deploy until a later
run is green. Re-running the failed jobs counts: GitHub reports the latest
attempt's conclusion. Before this gate (22 Dec 2026), the publish check only
waited for the image jobs, so a release with a red integration suite shipped,
and a `[skip ci]` commit shipped straight after a failed release build.

## Failed pulls

`deploy.sh` pulls every image before it restarts anything. A failed pull is retried twice (after
15 s and 30 s); if it still fails, the deploy exits non-zero with the stack still on its current
images, `last-deployed-sha` is left alone, and the next tick tries again. After the restart, the
deploy also fails if the gateway container is not running the image it just pulled.

Before 29 Dec 2026 a failed pull was logged and the deploy carried on. On 29 Dec every image pull
failed for about a second; the deploy restarted the old images, reported success, and every tick
after that logged `already at <sha>`. Production stayed on 1.160.8 until a manual redeploy.

## Why not GitHub Actions?

`.github/workflows/ci.yml` originally had a `deploy` job that
SSHed from a GH runner to the server's LAN address. GitHub runners are on public
IPs; the server is on a private LAN. The `ssh-keyscan` step always
failed.

Inverting the direction so the server polls GitHub sidesteps the
network problem entirely without a tunnel, a Tailscale, or a self-hosted
runner.

The 5-minute cadence is the sweet spot:

- Fast enough that operators do not notice the lag (~3.5 min mean)
- Slow enough to avoid hammering GitHub's API
- Aligns with the 6-minute wait in the
  [post-deploy CI probe](../synthetic-probe/#ci-mirror)

## Install (one-time, on the server)

```bash
# 1. Copy the auto-pull script to the stack dir
sudo install -m 0755 \
  /path/to/repo/scripts/homelab-auto-pull.sh \
  /opt/stacks/veta/auto-pull.sh
sudo chown miles:miles /opt/stacks/veta/auto-pull.sh

# 2. Install systemd units
sudo install -m 0644 \
  /path/to/repo/scripts/homelab-systemd/veta-auto-pull.service \
  /etc/systemd/system/
sudo install -m 0644 \
  /path/to/repo/scripts/homelab-systemd/veta-auto-pull.timer \
  /etc/systemd/system/

# 3. Enable + start
sudo systemctl daemon-reload
sudo systemctl enable --now veta-auto-pull.timer
```

## State files

| Path | Written by | Meaning |
| --- | --- | --- |
| `state/last-deployed-sha` | `auto-pull.sh` | Last main SHA we successfully ran `deploy.sh` for |
| `state/last-deployed-digest` | `auto-pull.sh` | `gateway:latest` digest when that deploy started. A later publish without a new main commit (a `[skip ci]` commit racing a publish, or a manual `workflow_dispatch` publish) changes the digest and triggers a redeploy |
| `state/auto-pull.lock` | `auto-pull.sh` | `flock` for single-instance guard |
| `.good-sha` | `deploy.sh` | Last SHA the gateway *reported* as its baked-in version after a successful deploy |

`.good-sha` and `last-deployed-sha` may legitimately diverge by one CI
cycle. They answer different questions and one is not a corrupted copy
of the other. See
[the SHA semantics note](#sha-semantics) below.

## Daily use

```bash
# When does it next run?
systemctl list-timers veta-auto-pull.timer

# Recent activity (deploys, retries, errors)
journalctl -u veta-auto-pull.service -n 50 --no-pager

# Force a check now (e.g. you just merged something hot)
sudo systemctl start veta-auto-pull.service

# Pause auto-deploys (e.g. during a manual debug session)
sudo systemctl stop veta-auto-pull.timer

# Resume
sudo systemctl start veta-auto-pull.timer
```

## GitHub API rate limit

Steps 2 and 3 call the GitHub REST API to read the commit's check runs and the CI runs on `main`. Without a token those calls share GitHub's anonymous limit of 60 requests an hour per IP address with everything else on the network, and once it is spent the script logs `check-runs API request failed (network/rate-limit?)` and defers every tick until the limit resets. This happened on 2026-11-28 and delayed a deploy by over 30 minutes.

When OpenBao holds `secret/veta/github` with a `GITHUB_API_TOKEN` key, the script authenticates its API calls with it (5,000 requests an hour). Use a fine-grained token scoped to this repository with read-only access to Actions, Checks and Contents. The host's AppRole can already read `secret/veta/*`. Without the secret, the script falls back to anonymous calls.

```bash
bao kv put secret/veta/github GITHUB_API_TOKEN=<token>
```

## SHA semantics

The two SHA files answer different questions:

- **`state/last-deployed-sha`**: "what main SHA did I last try to deploy?"
- **`.good-sha`**: "what SHA did the gateway report as its baked-in
  version after the deploy succeeded?"

These may diverge by one CI cycle: if main moves twice in 5 min
(dependabot plus a feature merge), CI rebuilds the gateway image twice.
By the time the second auto-pull tick fires, the gateway image for the
*newer* SHA might not be ready yet on GHCR. The pull picks up the
older image, the gateway reports `version = X`, and `.good-sha = X`
while `last-deployed-sha = Y`.

This is **expected, not a drift bug**.

## Source

- [`scripts/homelab-auto-pull.sh`](https://github.com/milesburton/veta-trading-platform/blob/main/scripts/homelab-auto-pull.sh)
- [`scripts/homelab-deploy.sh`](https://github.com/milesburton/veta-trading-platform/blob/main/scripts/homelab-deploy.sh)
- [`scripts/homelab-systemd/veta-auto-pull.service`](https://github.com/milesburton/veta-trading-platform/blob/main/scripts/homelab-systemd/veta-auto-pull.service)
- [`scripts/homelab-systemd/veta-auto-pull.timer`](https://github.com/milesburton/veta-trading-platform/blob/main/scripts/homelab-systemd/veta-auto-pull.timer)

## Related

- [Edge architecture](/veta-trading-platform/platform/edge-architecture/): how public traffic reaches what auto-pull deploys
- [CI/CD pipeline](/veta-trading-platform/development/ci-cd/): what happens *before* the server pulls the image
- [veta-tunnel](../veta-tunnel/): the secure tunnel that exposes the server publicly
- [veta-host-prune](../veta-host-prune/): daily cleanup of dangling images
- [Synthetic probe](../synthetic-probe/): closes the loop with a post-deploy check
- [Shut down the platform](../../../development/playbooks/shutdown-platform/): pause this timer before a manual maintenance shutdown
