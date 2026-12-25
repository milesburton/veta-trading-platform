---
title: Egress proxy
description: Allowlisting HTTP proxy and NTP server that is the only route to the internet for application containers.
---

The `egress-proxy` container is the single point through which application
services reach the internet. It runs Squid with a destination allowlist and
chrony as the NTP server for the gateway's SNTP clock check. Everything that is not on the
allowlist is refused with `403`.

## Networks

| Network | Internet route | Members |
| --- | --- | --- |
| `trading-net` | None (`internal: true`) | Every service except `ollama-model-pull` |
| `proxied-net` | None (`internal: true`); only `egress-proxy` can forward traffic out | `egress-proxy`, `gateway`, `market-data`, `discord-bot`, `news-aggregator` |
| `internet-net` | Direct | `egress-proxy`, `traefik`, `ollama-model-pull` |

`traefik` keeps a direct route because it publishes ports 80 and 443, which
Docker cannot do on an internal network. `ollama-model-pull` runs once at
startup and exits. It starts its own Ollama process, downloads the model into
the volume it shares with the `ollama` server if the model is not already
there, and never joins `trading-net`, so the long-running server needs no
route out. It is the remaining direct-egress exception and is noted in the
threat model.

Docker never changes the `internal` setting of a network that already exists,
and Compose does not recreate one whose definition changed. A network that
was first created without `internal: true` therefore stays routable however
the Compose file reads. This is why the proxied network is named
`proxied-net` and not the earlier `egress-net`, which predated the proxy on
the production host. `scripts/homelab-deploy.sh` compares every network declared
internal against what Docker reports after `up` and fails the deploy on a
mismatch. `ENFORCE_INTERNAL_NETWORKS=0` downgrades that to a warning, for
the window in which an old network is being recreated.

## Allowlist

The allowlist lives at `docker/egress-proxy/allowlist.txt` and is baked into
the image, so a change is a reviewed pull request and a redeploy, not a
runtime edit. A leading dot matches the domain and its subdomains.

| Entry | Used by |
| --- | --- |
| `.discord.com`, `.discord.gg` | `gateway` webhook notifier, `discord-bot` REST and WebSocket |
| `.polygon.io`, `.tiingo.com`, `.alphavantage.co` | `market-data` quote providers |
| `.finnhub.io` | `market-data-adapters` provider, when that service is given egress |
| `api.github.com` | `gateway` ticketing: issues raised from alerts and user bug reports, and the ticketing health probe |
| `feeds.finance.yahoo.com`, `feeds.content.dowjones.io`, `www.investing.com` | `news-aggregator`: the default RSS feeds (Yahoo Finance, MarketWatch, Investing.com), fetched directly |

The feed hosts and `api.github.com` are listed without a leading dot, so only those hosts match
and the rest of each domain stays refused. A news source added at runtime through
`POST /sources` only works once its host is on this list. A unit test checks that every default
feed host is allowed.

Until December 2026 the list still had `api.rss2json.com`, and not the feed hosts, after the
news aggregator had moved to fetching feeds directly. Every feed request was refused, so no news
was ingested.

## Telemetry

An internal network has no route to the Docker host either, so services
cannot send telemetry to a port published on the host. `lgtm-alloy` joins
`trading-net` and services export OTLP to `http://lgtm-alloy:4318` by
container name. The k6 runners write to `http://lgtm-prometheus:9090` the
same way.

Only ports 80 and 443 are accepted, and `CONNECT` only to 443. Squid does not
cache, strips `X-Forwarded-For` and sends no `Via` header, so the proxy does
not leak internal addresses to the destination.

## How services use it

Each proxied service receives `EGRESS_PROXY_URL=http://egress-proxy:3128`.
`#veta/bootstrap`, imported first by every service, installs a global undici
dispatcher that routes any request whose host name contains a dot through the
proxy and everything else (bare Compose service names, `localhost`, IP
literals) directly. No call site changes, and services that are not given the
variable behave as before.

`discord-bot` opens its WebSocket with `node:https`, which undici does not
cover, so it also receives `HTTPS_PROXY`, `NO_PROXY=localhost,127.0.0.1` and
`NODE_USE_ENV_PROXY=1`.

## NTP server

The gateway's RTS 25 clock check is UDP, which an HTTP proxy cannot carry.
The proxy container runs `chronyd`, which synchronises against the pool named
in `NTP_SERVER` (default `pool.ntp.org`) and answers on UDP port 123 to
clients on the networks the container is attached to at start. The gateway's `NTP_SERVER` is set to `egress-proxy`.
The port is not published on the host.

`chronyd` runs with `-x`: it never sets the system clock and needs no
`SYS_TIME` capability. It tracks how far the system clock is from its sources
and serves the corrected time, so the gateway's reading is the error of the
host clock.

A packet relay is not suitable here. SNTP assumes the request and the reply
take equal time, and any delay added in one direction appears as clock offset,
at half its size. Serving time next to the gateway keeps that path short and
symmetric, and the delay to the upstream sources is filtered by `chronyd`.

## Health and logs

The health check asks the proxy for a destination that is not on the list
and expects `403`: a healthy proxy is one that refuses. Squid's access log is
streamed to the container log; `TCP_DENIED/403` lines show what a service
tried to reach and could not.

```bash
scripts/veta-compose.sh logs --tail 50 egress-proxy | grep TCP_DENIED
```

A denied line for a legitimate destination means the allowlist needs an
entry. A denied line for anything else is worth an incident entry: a service
tried to reach somewhere it has no business reaching.

## Adding a destination

1. Add the domain to `docker/egress-proxy/allowlist.txt`, with a leading dot
   to include subdomains or without one to match a single host.
2. State in the pull request which service needs it and why.
3. After deploy, confirm with the service's own health or logs, and check the
   proxy log shows `TCP_TUNNEL/200` for the new host.
