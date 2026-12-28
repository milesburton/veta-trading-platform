---
title: Synthetic probe
description: External 60s liveness check from the edge server, with a CI mirror that runs after every merge to main.
---

The synthetic probe is a small script (Deno on the edge server, Node in CI) that simulates a user every
60 seconds. It is the source of truth for "is the deployment URL actually up
right now". Distinct from per-container healthchecks (which only know about
themselves) and Prometheus alert rules (which fire on metric thresholds),
the probe exercises the full user journey end-to-end.

## Where it runs

```mermaid
graph LR
    INET["Internet"]:::client
    EDGE["Edge server<br/><edge-server>"]:::edge
    PROBE["veta-synthetic-probe.timer<br/><i>every 60s</i><br/>/opt/veta-probe/probe.ts"]:::edge
    TRAEFIK["Traefik :443<br/><i>real-user ingress</i>"]:::gateway
    TUNNEL["Secure tunnel"]:::edge
    HL["Server Traefik :443<br/>frontend / gateway / etc."]:::support

    INET -->|"HTTPS"| EDGE
    EDGE --> PROBE
    EDGE --> TRAEFIK
    PROBE -->|"GET /<br/>POST /oauth/guest<br/>GET /api/gateway/ready"| TRAEFIK
    TRAEFIK --> TUNNEL
    TUNNEL --> HL

    classDef client fill:#818cf8,stroke:#6366f1,color:#fff
    classDef edge fill:#a78bfa,stroke:#7c3aed,color:#fff
    classDef gateway fill:#f59e0b,stroke:#d97706,color:#000
    classDef support fill:#94a3b8,stroke:#64748b,color:#000
```

The probe runs on the **same machine that handles real traffic**,
so its `fetch()` call traverses the same Traefik, tunnel, and server path
real users do. A probe on the server itself would always think the
platform was fine because it would skip the tunnel hop.

## What it checks

Six end-to-end steps per cycle. Step 6 places a real order, so it runs only when
`PROBE_SUBMIT_ORDER` is true: CI's post-deploy probe sets it once per merge, and the
60 s edge timer leaves it off (the run logs `step_skipped`). Total wall-clock budget is
roughly one probe timeout window plus WebSocket handshake latency.

| # | Step | Expected |
| --- | --- | --- |
| 1 | `GET /` | HTTP 200, body contains `__version` or `VETA` markers |
| 2 | `POST /api/gateway/api/user-service/oauth/guest` | HTTP 200, `Set-Cookie: veta_user=…` |
| 3 | `GET /api/gateway/ready` (with cookie) | HTTP 200, `{"ready":true}` |
| 4 | `GET /api/gateway/api/user-service/personas` (with cookie) | HTTP 200, non-empty personas list |
| 5 | `WS /ws/gateway` | Authenticates with the guest token, then at least one `marketUpdate` frame arrives within timeout. The gateway sends market data only to signed-in sockets |
| 6 | `WS /ws/gateway` (only with `PROBE_SUBMIT_ORDER`) | Auth succeeds, order submit returns `orderAck`, terminal `orderEvent` observed |

After the steps, pass or fail, the probe calls `DELETE /api/gateway/api/user-service/sessions`
with its guest cookie, so it leaves no live session behind and user-service's guest purge removes
the guest on its next hourly run ([#1574](https://github.com/milesburton/veta-trading-platform/issues/1574)).
A failed logout never fails the probe.

Step 2 uses the public-guest-trading endpoint from [PR #234](https://github.com/milesburton/veta-trading-platform/pull/234)
so the probe does not need long-lived credentials. If the platform's guest
mode is disabled (`PUBLIC_GUEST_TRADING=false`) step 2 returns 403 and the
probe correctly fails, which is a meaningful signal (someone disabled the
public path).

## What it catches

- Edge Traefik dead or mis-configured
- Secure tunnel down
- Server Traefik dead
- Server gateway or user-service dead
- `PUBLIC_GUEST_TRADING` flag flipped off
- TLS cert expired or mis-issued
- Market-feed WebSocket delivery failures
- OMS/EMS order lifecycle regressions visible to authenticated sessions

## What it does not catch (yet)

- Slow degradation that still returns one frame and one terminal order event
- Order management controls beyond submit and terminal lifecycle (for example kill/resume)
- Market data quality drift (for example stale-but-present ticks or candles)

These remain intentionally out of scope until the current checks build a
longer reliability track record.

## Output

One JSON line per step to journald. Example successful run:

```json
{"service":"synthetic-probe","ts":"2026-05-15T10:13:06.515Z","event":"step","step":1,"name":"root","outcome":"ok","durationMs":560.04,"status":200}
{"service":"synthetic-probe","ts":"2026-05-15T10:13:06.720Z","event":"step","step":2,"name":"guest_login","outcome":"ok","durationMs":201.45,"status":200}
{"service":"synthetic-probe","ts":"2026-05-15T10:13:06.771Z","event":"step","step":3,"name":"gateway_ready","outcome":"ok","durationMs":48.46,"status":200}
{"service":"synthetic-probe","ts":"2026-05-15T10:13:06.772Z","event":"probe_done","outcome":"ok","totalMs":818.11}
```

The service exits 0 if all steps green, 1 on any failure.

## Alerting

systemd `OnFailure=` invokes `/opt/veta-probe/alert.sh failure` on every
non-zero exit. The script maintains a counter at
`/var/lib/veta-probe/consecutive_failures` and POSTs a webhook on the Nth
failure (default 3, so ~3 minutes detection lag). After recovery, the next
green run triggers `alert.sh recovery` which POSTs a recovery webhook and
resets the counter.

| Env var (in `/etc/veta-probe.env`) | Default | Effect |
| --- | --- | --- |
| `ALERT_WEBHOOK_URL` | empty | If unset, alerts are logged to journald only |
| `FAIL_THRESHOLD` | `3` | Consecutive failures before alerting (3 × 60 s ≈ 3 min) |
| `PROBE_BASE_URL` | `https://veta.mnetcs.com` | Override for testing |
| `PROBE_TIMEOUT_MS` | `10000` | Per-step timeout |
| `PROBE_SUBMIT_ORDER` | off | `true`, `1`, `yes` or `on` runs step 6, which places a real order |

## CI mirror

`.github/workflows/post-deploy-probe.yml` runs the same probe binary from
a GitHub Actions runner after a push to `main`. It skips release-please version
commits and pushes that change nothing a Docker image is built from. Otherwise it:

1. Waits for CI on the commit to finish. Images are published only when CI passes, so
   the probe is skipped if CI fails or is cancelled.
2. Polls the gateway `/health` endpoint until its reported commit SHA matches the
   merged commit, which means the server auto-pull timer has rolled out the new images.
   If a newer commit that contains it goes live first (usually the release-please commit,
   whose own run skips the probe), it probes that build instead. It waits up to 45 minutes,
   because merge to live usually takes 30 to 40. Probe runs are never cancelled (one
   concurrency group per commit).
3. Runs `synthetic-probe/probe.ts` with `PROBE_SUBMIT_ORDER=true` (the full order
   journey) against the deployment URL, with up to 3 retries (30 s apart) to absorb
   deploy jitter.
4. Fails the workflow on persistent failure, so the standard GH email goes
   out.

This is a **third independent vantage point** on top of (a) the edge server probe
and (b) per-container healthchecks. If the edge probe and the CI probe
disagree, the divergence itself is signal. For example, an edge-local network
issue would show up on the edge probe only, while a TLS or DNS issue would
show up everywhere.

## Daily use

```bash
ssh <user>@<edge-server>

# When does it next run?
systemctl list-timers veta-synthetic-probe.timer

# Recent results
sudo journalctl -u veta-synthetic-probe.service -n 40 --no-pager

# Only failures
sudo journalctl -u veta-synthetic-probe.service --no-pager \
  | grep -E '"outcome":"fail"|"failedAtStep"'

# Force a run now (useful while debugging an outage)
sudo systemctl start veta-synthetic-probe.service

# Pause (maintenance window)
sudo systemctl stop veta-synthetic-probe.timer
sudo systemctl start veta-synthetic-probe.timer

# Reset the consecutive-failure counter
sudo rm /var/lib/veta-probe/consecutive_failures
```

## Operating cost

- ~3 HTTPS requests per minute against the deployment URL
- ~1 KB JSON written to journald per cycle
- One Deno cold start per cycle (no daemon)
- Total: negligible on the edge server (single-digit MB RSS during the probe
  run, idle the rest of the minute)

## Future work

- **Loki shipping**: ship the journald lines from the edge server to the server Loki
  so probe history is queryable in Grafana alongside service logs. Needs
  an alloy / vector / promtail sidecar on the edge server.
- **SLO dashboard**: once Loki shipping is in place, build a Grafana
  panel for rolling 24 h / 7 d / 30 d availability.
- **v2 checks**: richer WS health (frame cadence), cancel/resume controls,
  and market-data freshness. Each adds coverage at the cost of more
  flakiness surface; add them one at a time.

## Source

- `synthetic-probe/probe.ts`: the probe (Deno or Node 24)
- `synthetic-probe/alert.sh`: failure / recovery handler
- `synthetic-probe/deploy/`: systemd units
- `synthetic-probe/README.md`: install instructions
- `.github/workflows/post-deploy-probe.yml`: CI mirror
