# Homelab systemd units

Three systemd timers / services manage the homelab's continuous-deploy

- ingress lifecycle. Install commands are minimal here; **full docs** for
  each are in Astro.

| Unit                               | What it does                                                                                                     | Astro page                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `veta-auto-pull.{service,timer}`   | Polls `origin/main` every 5 min, runs `deploy.sh` on SHA change                                                  | [veta-auto-pull](https://milesburton.github.io/veta-trading-platform/platform/supporting/veta-auto-pull/)    |
| `veta-tunnel.service`              | `autossh` reverse tunnel to the OVH edge, public traffic comes back via this                                     | [veta-tunnel](https://milesburton.github.io/veta-trading-platform/platform/supporting/veta-tunnel/)          |
| `veta-host-prune.{service,timer}`  | Daily Docker prune (04:00 UTC). Stops auto-pull image churn from filling disk                                    | [veta-host-prune](https://milesburton.github.io/veta-trading-platform/platform/supporting/veta-host-prune/)  |
| `veta-full-backup.{service,timer}` | Daily age-encrypted backup of both databases, the vault, config and state volumes (03:30 UTC)                    | [Full platform backup](https://milesburton.github.io/veta-trading-platform/platform/supporting/full-backup/) |
| `veta.slice`, `ci.slice`           | CPU isolation between production containers and everything else on the host (load generators, ad hoc containers) | [CPU isolation](#cpu-isolation-slices)                                                                       |

## One-time install (all three)

```bash
# 1. auto-pull
sudo install -m 0755 /path/to/repo/scripts/homelab-auto-pull.sh /opt/stacks/veta/auto-pull.sh
sudo install -m 0644 /path/to/repo/scripts/homelab-systemd/veta-auto-pull.{service,timer} /etc/systemd/system/

# 2. tunnel: generate keypair first (see Astro page for the OVH side)
sudo apt-get install -y autossh
sudo install -d -m 0700 -o root -g root /etc/veta-tunnel
sudo ssh-keygen -t ed25519 -N "" -C veta-tunnel@homelab -f /etc/veta-tunnel/id_ed25519
sudo install -m 0644 /path/to/repo/scripts/homelab-systemd/veta-tunnel.service /etc/systemd/system/
echo 'VETA_EDGE_HOST=<edge-host>' | sudo install -m 0600 /dev/stdin /etc/veta-tunnel/env

# 3. host-prune
sudo install -m 0644 /path/to/repo/scripts/homelab-systemd/veta-host-prune.{service,timer} /etc/systemd/system/

# Enable them all
sudo systemctl daemon-reload
sudo systemctl enable --now veta-auto-pull.timer veta-tunnel.service veta-host-prune.timer
```

## CPU isolation (slices)

Production shares the box with load generators and other ad hoc containers.
Every container defaults to `ci.slice`, and production opts into `veta.slice`,
so anything that is not production only gets spare CPU time:

```bash
sudo install -m 0644 /path/to/repo/scripts/homelab-systemd/{veta,ci}.slice /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start veta.slice ci.slice
[ -f /etc/docker/daemon.json ] || echo '{}' | sudo tee /etc/docker/daemon.json
sudo jq '. + {"cgroup-parent": "ci.slice"}' /etc/docker/daemon.json > /tmp/daemon.json
sudo install -m 0644 /tmp/daemon.json /etc/docker/daemon.json
sudo systemctl restart docker
```

Then add `VETA_CGROUP_PARENT=veta.slice` to `/opt/stacks/veta/.env`. It is
not a secret, so it stays in `.env` rather than OpenBao.

The slices share every CPU and are separated by weight, not by CPU ID:
`veta.slice` has `CPUWeight=1000`, `ci.slice` has `CPUWeight=50` and a hard
`CPUQuota=400%` (four CPUs' worth). Production can use the whole box, CI only
gets spare time and never more than four CPUs. Do not pin `AllowedCPUs`: the
host's online CPU IDs are not contiguous and can change when the container
host restarts, which silently shrinks a pinned set. Check the live split with
`cat /sys/fs/cgroup/{veta,ci}.slice/cpu.weight /sys/fs/cgroup/ci.slice/cpu.max`.
Containers created before the daemon change keep an empty cgroup parent and
land in `ci.slice` on their next start, so recreate production with
`scripts/veta-compose.sh up -d --force-recreate` after setting `VETA_CGROUP_PARENT`.
Verify with `cat /proc/<pid>/cgroup` for a container's main process.

Per-unit operational commands (`systemctl status`, `journalctl`, etc.)
are documented on each Astro page linked above.

## Related env / secrets

These homelab settings are required for production routes to work
end-to-end. Secrets (`OAUTH_*`, the htpasswd and webhook values) live in
OpenBao at `secret/veta/platform`; non-secret flags (`OAUTH_ALLOW_PUBLIC_REGISTER`,
`VETA_CGROUP_PARENT`, `PUBLIC_GUEST_TRADING`) stay in `/opt/stacks/veta/.env`.
See [Secrets](https://milesburton.github.io/veta-trading-platform/development/deployment/#secrets):

- **`OAUTH_SHARED_SECRET`** and **`OAUTH_USER_SECRETS`**, see
  [Security posture](https://milesburton.github.io/veta-trading-platform/platform/security/)
- **`GRAFANA_BASICAUTH_HTPASSWD`**, gates the public `/grafana` route.
  See [Observability](https://milesburton.github.io/veta-trading-platform/platform/observability/)
- **`DISCORD_WEBHOOK_URL`**, alerts channel for both Grafana platform
  alerts and frontend-emitted user alerts (kill switch, order rejected).
  See [Alert routing](https://milesburton.github.io/veta-trading-platform/platform/observability/alerts/)
- **`DISCORD_BUG_WEBHOOK_URL`**, dedicated webhook for user-submitted
  bug reports. Falls back to `DISCORD_WEBHOOK_URL` when unset. See
  [User bug reports](https://milesburton.github.io/veta-trading-platform/platform/observability/bug-reports/)
- **`OAUTH_ALLOW_PUBLIC_REGISTER`**, default `false`. The sign-in page
  has no registration form; the flag only enables `POST /oauth/register`
  for integration tests.
- **`LOCAL_ADMIN_SIGN_IN`**, default `false`. Admin signs in through single
  sign-on only, and admin accounts are left out of the demo persona list.
- **`VETA_CGROUP_PARENT`**: set to `veta.slice` so every compose service
  runs on the production CPU set. Unset means Docker's default cgroup
  parent. See [CPU isolation](#cpu-isolation-slices) above.
- **`PUBLIC_GUEST_TRADING`**, when `true`, anonymous users can place
  rate-limited orders via the `/oauth/guest` endpoint. See
  [synthetic probe](https://milesburton.github.io/veta-trading-platform/platform/supporting/synthetic-probe/)
  (the probe uses this endpoint).

The OVH-side `ALERT_WEBHOOK_URL` for the synthetic probe is separate
and lives in `/etc/veta-probe.env` on the OVH box. See the
[Synthetic probe](https://milesburton.github.io/veta-trading-platform/platform/supporting/synthetic-probe/)
page.
