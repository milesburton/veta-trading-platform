#!/usr/bin/env bash
# Polls origin/main and runs deploy.sh when a new commit lands.
# Designed to be invoked by a systemd timer (or cron) on the homelab,
# every 5 minutes. Idempotent and safe to run concurrently: uses an
# advisory flock so overlapping invocations bail.
#
# Why this exists: GitHub Actions runners can't reach the homelab's
# private LAN. Inverting the direction, the homelab
# polls GitHub: sidesteps the network problem entirely without a
# tunnel.
#
# State files: $STATE_DIR/last-deployed-sha     (full 40-char SHA)
#              $STATE_DIR/last-deployed-digest  (gateway :latest digest)
# Lock file:   $STATE_DIR/auto-pull.lock
#
# Logs to journald via stdout when invoked under systemd; falls back
# to the calling shell's stdout otherwise.

set -euo pipefail

STACK_DIR="${STACK_DIR:-/opt/stacks/veta}"
STATE_DIR="${STATE_DIR:-$STACK_DIR/state}"
REPO_URL="${REPO_URL:-https://github.com/milesburton/veta-trading-platform.git}"
REPO_REF="${REPO_REF:-main}"
REPO_SLUG="${REPO_SLUG:-milesburton/veta-trading-platform}"
DEPLOY_SCRIPT="${DEPLOY_SCRIPT:-$STACK_DIR/deploy.sh}"
DIGEST_IMAGE="${DIGEST_IMAGE:-gateway}"
AUTO_PULL_SCRIPT="${AUTO_PULL_SCRIPT:-$STACK_DIR/auto-pull.sh}"

LAST_DEPLOYED_FILE="$STATE_DIR/last-deployed-sha"
LAST_DIGEST_FILE="$STATE_DIR/last-deployed-digest"
LOCK_FILE="$STATE_DIR/auto-pull.lock"

mkdir -p "$STATE_DIR"

log() { echo "[auto-pull] $(date -u +%H:%M:%S) $*"; }
fail() { echo "[auto-pull] ERROR: $*" >&2; exit 1; }

# Single-instance guard. Returns 1 (and exits 0) if another invocation holds the lock.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  log "another invocation is already running; exiting"
  exit 0
fi

[[ -x "$DEPLOY_SCRIPT" ]] || fail "$DEPLOY_SCRIPT not found or not executable"

GITHUB_API_TOKEN="${GITHUB_API_TOKEN:-}"

load_github_api_token() {
  local lib="$STACK_DIR/scripts/lib/openbao-env.sh"
  [[ -z "$GITHUB_API_TOKEN" && -r "$lib" ]] || return 0
  # shellcheck source=lib/openbao-env.sh
  . "$lib"
  openbao_configured || return 0
  openbao_export_if_present github || log "could not read the GitHub API token from OpenBao, using anonymous API calls"
}

github_api() {
  if [[ -n "$GITHUB_API_TOKEN" ]]; then
    curl -sf --max-time 10 -H @<(printf 'Authorization: Bearer %s' "$GITHUB_API_TOKEN") "$@"
  else
    curl -sf --max-time 10 "$@"
  fi
}

load_github_api_token

remote_sha() {
  git ls-remote "$REPO_URL" "refs/heads/$REPO_REF" 2>/dev/null | awk '{print $1}' | head -c 40
}

last_sha() {
  if [[ -f "$LAST_DEPLOYED_FILE" ]]; then
    cat "$LAST_DEPLOYED_FILE"
  fi
}

# ls-remote reports a SHA the instant a commit lands on main: often
# well before the CI workflow that builds and publishes GHCR images for
# that commit has finished. Deploying immediately means `docker compose
# pull` finds nothing new (the image tag hasn't been re-pushed yet),
# `up -d` silently keeps the old container running, and last-deployed-sha
# still gets marked as this SHA: so no later tick ever retries it.
# 2026-07-04: this exact race left the frontend a week+ stale in
# production while auto-pull kept reporting "already at <sha>".
#
# Guard against it by requiring every "Publish ... :latest (gated)"
# check-run for the target SHA to be `completed` before deploying. If
# none exist yet, or any are still queued/in_progress, the commit's
# publish step hasn't caught up: skip this tick and let the next one
# re-check. This does not require a GitHub token: check-runs are
# readable anonymously on a public repo.
publish_checks_ready() {
  local sha="$1"
  local page=1
  local total_gated=0
  local incomplete=0
  local failed=0
  while :; do
    local resp
    resp=$(github_api \
      "https://api.github.com/repos/$REPO_SLUG/commits/$sha/check-runs?per_page=100&page=$page") \
      || { log "check-runs API request failed (network/rate-limit?), treating as not ready"; return 1; }
    local page_stats count page_incomplete page_failed returned
    # Parses the whole page once and prints four counts, defaulting every
    # field to "" via .get() so a check-run missing an expected key can't
    # raise and kill the (set -e) caller: it's just counted as neither
    # complete nor successful, which correctly keeps us in "not ready".
    page_stats=$(echo "$resp" | python3 -c '
import json,sys
d=json.load(sys.stdin)
runs=[c for c in d.get("check_runs",[])
      if str(c.get("name","")).startswith("Publish ") and str(c.get("name","")).endswith(":latest (gated)")]
incomplete=sum(1 for c in runs if c.get("status") != "completed")
failed=sum(1 for c in runs if c.get("status") == "completed" and c.get("conclusion") not in ("success", "skipped", "neutral"))
print(len(runs))
print(incomplete)
print(failed)
print(len(d.get("check_runs",[])))
') || { log "check-runs response could not be parsed, treating as not ready"; return 1; }
    count=$(echo "$page_stats" | sed -n '1p')
    page_incomplete=$(echo "$page_stats" | sed -n '2p')
    page_failed=$(echo "$page_stats" | sed -n '3p')
    returned=$(echo "$page_stats" | sed -n '4p')
    total_gated=$((total_gated + count))
    incomplete=$((incomplete + page_incomplete))
    failed=$((failed + page_failed))
    [[ "$returned" -lt 100 ]] && break
    page=$((page + 1))
  done
  if [[ "$total_gated" -eq 0 ]]; then
    log "no 'Publish ... :latest (gated)' check-runs found for ${sha:0:7} yet, not ready"
    return 1
  fi
  if [[ "$failed" -gt 0 ]]; then
    log "$failed/$total_gated publish check-runs FAILED for ${sha:0:7}, refusing to deploy this SHA"
    return 1
  fi
  if [[ "$incomplete" -gt 0 ]]; then
    log "$incomplete/$total_gated publish check-runs still in progress for ${sha:0:7}, not ready"
    return 1
  fi
  return 0
}

# [skip ci] commits (release-please screenshot updates, etc.) never get
# Publish check-runs: CI doesn't run for them at all: so
# publish_checks_ready would block on them forever. They also carry no
# new images to wait for, so it's safe to deploy immediately (mainly to
# pick up any config-file changes via sync_configs).
#
# Detecting this by grepping the commit message for the literal string
# "[skip ci]" is a trap: a squash-merge concatenates every commit body
# into the merge commit, and this very script's own commit message
# *describes* the "[skip ci] bypass" in prose: which then matches the
# substring check on its own merge commit and wrongly skips the gate for
# a commit that has real code changes and IS waiting on CI. (Caught live
# on d62a45a5, the squash-merge of the PR that introduced this check.)
#
# Ask GitHub directly instead: query the CI workflow's own runs filtered
# by head_sha. A SHA that GitHub Actions skipped (native [skip ci]) never
# gets a CI workflow run at all, so total_count is 0: an unambiguous,
# content-independent signal.
#
# This used to check total_count of /commits/<sha>/check-runs instead
# (i.e. check-runs from ANY workflow, not just CI). That broke in
# practice: other push/workflow_run-triggered workflows (Dependabot
# Updates, Notify Discord's deploy-success/ci-failure/pr-merged jobs)
# still post check-runs against a [skip ci] commit even though CI itself
# never ran, so total_count was never 0 and publish_checks_ready blocked
# forever waiting for Publish runs that could never appear. (Caught live
# on bf883581: a badge-update [skip ci] commit: which stuck the gate
# for ~23h.) Querying the CI workflow specifically sidesteps that.
has_no_check_runs() {
  local sha="$1"
  local resp
  resp=$(github_api \
    "https://api.github.com/repos/$REPO_SLUG/actions/workflows/ci.yml/runs?head_sha=$sha") \
    || return 1
  local total
  total=$(echo "$resp" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("total_count", -1))' 2>/dev/null) \
    || return 1
  [[ "$total" == "0" ]]
}

# Main CI must be green before anything deploys. The publish gate above
# only waits for the image jobs, so a commit whose tests failed still
# shipped (1.139.0, 22 Dec 2026: integration suite red). And a [skip ci]
# commit has no CI run of its own, so it used to deploy straight after a
# failed release run, redeploying the old images (1.139.1, same day).
#
# ci_gate <sha> returns 0 only when CI for that SHA concluded success, or,
# for a SHA with no CI run ([skip ci]), when the latest completed CI run
# on $REPO_REF did. Pending defers to the next tick; failure, cancelled or
# anything else refuses until a later run is green (a re-run of the failed
# run counts: GitHub reports its latest attempt).
ci_conclusion() {
  # Prints the conclusion and head SHA of the newest CI run matching the
  # query string, "pending <sha>" if it hasn't finished, or "none".
  local query="$1" resp
  resp=$(github_api \
    "https://api.github.com/repos/$REPO_SLUG/actions/workflows/ci.yml/runs?$query&per_page=1") \
    || return 1
  echo "$resp" | python3 -c '
import json,sys
runs=json.load(sys.stdin).get("workflow_runs",[])
if not runs:
    print("none -")
else:
    r=runs[0]
    state=r.get("conclusion") if r.get("status")=="completed" else "pending"
    print((state or "unknown") + " " + str(r.get("head_sha") or "-"))
'
}

ci_gate() {
  local sha="$1" result state run_sha
  result=$(ci_conclusion "head_sha=$sha") \
    || { log "CI runs API request failed for ${sha:0:7}, treating as not ready"; return 1; }
  read -r state run_sha <<<"$result"
  if [[ "$state" == "none" ]]; then
    result=$(ci_conclusion "branch=$REPO_REF&status=completed") \
      || { log "CI runs API request failed for $REPO_REF, treating as not ready"; return 1; }
    read -r state run_sha <<<"$result"
    if [[ "$state" == "none" ]]; then
      log "no completed CI run on $REPO_REF to vouch for ${sha:0:7}, not deploying"
      return 1
    fi
    if [[ "$state" != "success" ]]; then
      log "latest CI run on $REPO_REF (${run_sha:0:7}) concluded $state, refusing to deploy ${sha:0:7}"
      return 1
    fi
    return 0
  fi
  case "$state" in
    success) return 0 ;;
    pending) log "CI for ${sha:0:7} still running, not ready"; return 1 ;;
    *) log "CI for ${sha:0:7} concluded $state, refusing to deploy this SHA"; return 1 ;;
  esac
}

latest_digest() {
  local token
  token=$(curl -sf --max-time 10 \
    "https://ghcr.io/token?scope=repository:$REPO_SLUG/$DIGEST_IMAGE:pull" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])' 2>/dev/null) \
    || return 1
  curl -sfI --max-time 10 \
    -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json" \
    "https://ghcr.io/v2/$REPO_SLUG/$DIGEST_IMAGE/manifests/latest" \
    | awk 'tolower($1)=="docker-content-digest:" {print $2}' | tr -d '\r'
}

ci_idle_on_ref() {
  local status total
  for status in in_progress queued; do
    total=$(github_api \
      "https://api.github.com/repos/$REPO_SLUG/actions/workflows/ci.yml/runs?branch=$REPO_REF&status=$status&per_page=1" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin).get("total_count", -1))' 2>/dev/null) \
      || return 1
    [[ "$total" == "0" ]] || return 1
  done
}

# Tests source this file for its functions and stop here.
if [[ "${AUTO_PULL_SOURCE_ONLY:-}" == "1" ]]; then
  return 0 2>/dev/null || exit 0
fi

REMOTE=$(remote_sha)
if [[ -z "$REMOTE" ]]; then
  log "could not fetch remote SHA, network problem? exiting without deploying"
  exit 0
fi

LAST=$(last_sha)
DIGEST=$(latest_digest || true)
LAST_DIGEST=$(cat "$LAST_DIGEST_FILE" 2>/dev/null || true)

if [[ "$REMOTE" == "$LAST" ]]; then
  if [[ -z "$DIGEST" || "$DIGEST" == "$LAST_DIGEST" ]]; then
    log "already at $REMOTE, nothing to do"
    exit 0
  fi
  if ! ci_idle_on_ref; then
    log ":latest digest changed for ${REMOTE:0:7} but CI on $REPO_REF is still running; deferring to next tick"
    exit 0
  fi
  if ! ci_gate "$REMOTE"; then
    exit 0
  fi
  log ":latest digest changed (${LAST_DIGEST:-none} -> $DIGEST) with no new commit, redeploying ${REMOTE:0:7}"
elif has_no_check_runs "$REMOTE"; then
  if ! ci_idle_on_ref; then
    log "remote=${REMOTE:0:7} has no CI run but CI on $REPO_REF is still running; deferring to next tick"
    exit 0
  fi
  if ! ci_gate "$REMOTE"; then
    exit 0
  fi
  log "remote=${REMOTE:0:7} last-deployed=${LAST:0:7}, no CI check-runs at all (skip-ci or actions disabled), running deploy"
elif ! publish_checks_ready "$REMOTE"; then
  log "remote=${REMOTE:0:7} last-deployed=${LAST:0:7}, publish not confirmed complete; deferring to next tick"
  exit 0
elif ! ci_gate "$REMOTE"; then
  exit 0
else
  log "remote=${REMOTE:0:7} last-deployed=${LAST:0:7}, publish confirmed complete and CI green, running deploy"
fi

# Self-update deploy.sh from the freshly-fetched repo before running it.
# Otherwise a fix to deploy.sh in main is unreachable: the script can't
# update itself.
checkout=$(mktemp -d)
# shellcheck disable=SC2064
trap "rm -rf '$checkout'" EXIT
if git clone --depth 1 --branch "$REPO_REF" --filter=blob:none "$REPO_URL" "$checkout" >/dev/null 2>&1; then
  if [[ -f "$checkout/scripts/homelab-deploy.sh" ]]; then
    install -m 0755 "$checkout/scripts/homelab-deploy.sh" "$DEPLOY_SCRIPT"
    log "refreshed $DEPLOY_SCRIPT from main"
  fi
  if [[ -f "$checkout/scripts/homelab-auto-pull.sh" && -f "$AUTO_PULL_SCRIPT" ]] \
    && ! cmp -s "$checkout/scripts/homelab-auto-pull.sh" "$AUTO_PULL_SCRIPT"; then
    install -m 0755 "$checkout/scripts/homelab-auto-pull.sh" "$AUTO_PULL_SCRIPT"
    log "refreshed $AUTO_PULL_SCRIPT from main; takes effect next tick"
  fi
else
  log "could not refresh $DEPLOY_SCRIPT from main; running existing copy"
fi

if GITHUB_SHA="$REMOTE" "$DEPLOY_SCRIPT"; then
  printf '%s' "$REMOTE" > "$LAST_DEPLOYED_FILE"
  if [[ -n "$DIGEST" ]]; then
    printf '%s' "$DIGEST" > "$LAST_DIGEST_FILE"
  fi
  log "deployed ${REMOTE:0:7} successfully"
else
  log "deploy failed; leaving $LAST_DEPLOYED_FILE unchanged so we retry next tick"
  exit 1
fi
