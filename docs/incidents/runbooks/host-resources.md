# Server CPU and metrics runbook

Covers `HostCpuHigh` and `HostMetricsDown`. Both show in Grafana and do not post to Discord.

## HostCpuHigh

The server's CPU has been above 85% for 30 minutes.

1. Open the **Server and Container Resources** dashboard and look at **Busiest containers**.
2. Check when it started, and compare that with the last deploy:

   ```bash
   docker ps --format '{{.Names}} {{.Status}}' | sort
   ```

3. Check for work that was started by hand, such as the load generator:

   ```bash
   docker ps --format '{{.Names}}' | grep loadgen
   ```

4. If one service is responsible, read its logs before restarting it:

   ```bash
   docker logs --since 30m <container> | tail -100
   ```

In production the server is an LXC container. Other guests on the same machine can slow it down without showing on this dashboard.

## HostMetricsDown

No server or container metrics have arrived for 10 minutes. VETA itself is not affected.

1. Check that the collector is running, and read its errors:

   ```bash
   docker ps -a --filter name=lgtm-host-metrics
   docker logs --since 30m lgtm-host-metrics | grep -E 'level=(error|warn)'
   ```

2. Check that Prometheus is up, because the collector sends its data there:

   ```bash
   docker ps --filter name=lgtm-prometheus
   ```

3. Restart the collector:

   ```bash
   docker restart lgtm-host-metrics
   ```
