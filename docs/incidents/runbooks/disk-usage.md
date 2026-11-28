# Runbook: host disk usage and disk-monitor

Covers `DiskUsageHigh` (above 80%), `DiskUsageCritical` (above 92%) and `DiskMonitorDown`.
At 92% the host is close to an outage: Postgres and Redpanda both fail when the disk fills.

## Find what is using the space

1. `df -h` on the host, then `docker system df` for images, containers and volumes.
2. Large volumes are usually Redpanda data, Postgres data, the backups volume or Loki and
   Tempo data. Check Redpanda topic write rates first, since a runaway producer fills the
   disk quickly (see the Redpanda runbook).
3. Old images and build cache are the safest to remove: `docker image prune` and
   `docker builder prune`. The weekly host-prune timer does this on Sundays.

## Do not

Do not delete files inside volume directories by hand. Remove data through the owning
service, or restore from backup if a volume is damaged.

## Tempo data keeps growing

Tempo keeps traces for 24 hours (`block_retention` in `observability/tempo.yaml`). If the
`tempo-data` volume holds blocks much older than that, retention is not running.

1. Check `docker logs lgtm-tempo` for `failed to poll or create index for tenant`. When the
   block poller fails, the compactor sees no blocks and nothing is ever deleted.
2. The usual cause is a block whose `meta.json` or `meta.compacted.json` is not valid JSON.
   Find it by parsing every meta file under `blocks/single-tenant/`, and move that block
   directory out of the volume. A compacted block is already merged into another block.
3. If the backlog is large, Tempo can need more memory to index it than its limit allows,
   and retention stalls. On 2026-11-28 about 59,000 expired blocks (131 GB) were cleared
   this way: stop `lgtm-tempo`, delete only block directories whose `meta.json` `endTime`
   is older than the retention period, plus blocks that only have `meta.compacted.json`,
   delete `index.json.gz` and `index.pb.zst` so the tenant index rebuilds, then start Tempo.
   This is the one case where deleting inside a volume by hand is expected, because it
   removes exactly what Tempo's own retention would.

## DiskMonitorDown

The disk-monitor container is not being scraped. Check it is running with
`docker ps --filter name=disk-monitor`. A stale bind mount is the usual cause after a
script change, and the deploy restarts the container to pick it up.
