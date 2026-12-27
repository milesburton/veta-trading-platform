#!/usr/bin/env bash
# Waits for a PR's required checks. A failure opens (or updates) an issue, then the failed
# jobs are re-run, at most MAX_RERUNS times. Exits 0 only when every required check is green.
# Used by .github/workflows/trusted-automerge.yml; see docs/development/ci-cd.md.
set -euo pipefail

: "${PR_URL:?}" "${PR_NUMBER:?}" "${HEAD_SHA:?}"
MAX_RERUNS="${MAX_RERUNS:-2}"
LABEL="ci-failure"
TITLE="CI: required checks failed on PR #${PR_NUMBER}"

wait_for_registration() {
  for i in $(seq 1 30); do
    gh pr checks "$PR_URL" --required >/dev/null 2>&1 && return 0
    echo "Required checks not registered yet (attempt $i)…"
    sleep 10
  done
}

failed_checks() {
  gh pr checks "$PR_URL" --required --json name,bucket,link \
    --jq '.[] | select(.bucket == "fail" or .bucket == "cancel") | "\(.name)\t\(.link)"'
}

run_ids() {
  grep -o 'actions/runs/[0-9]*' | cut -d/ -f3 | sort -u
}

issue_number() {
  gh issue list --state open --label "$LABEL" --search "\"$TITLE\" in:title" \
    --json number --jq '.[0].number // empty'
}

report_failure() {
  local attempt="$1" failures="$2" body issue
  body=$(printf 'Required checks failed on %s (head %s), attempt %s of %s:\n\n%s\n' \
    "$PR_URL" "$HEAD_SHA" "$((attempt + 1))" "$((MAX_RERUNS + 1))" \
    "$(printf '%s\n' "$failures" | awk -F'\t' '{print "- [" $1 "](" $2 ")"}')")
  issue=$(issue_number)
  if [ -n "$issue" ]; then
    gh issue comment "$issue" --body "$body"
  else
    gh label create "$LABEL" --color B60205 --description "A required CI check failed" \
      --force >/dev/null
    gh issue create --title "$TITLE" --label "$LABEL" --body "$body"
  fi
}

note_recovery() {
  local issue
  issue=$(issue_number)
  [ -n "$issue" ] && gh issue comment "$issue" --body "Passed after $1 re-run(s) on $HEAD_SHA."
  return 0
}

rerun_failed() {
  local id
  for id in $(printf '%s\n' "$1" | run_ids); do
    gh run watch "$id" >/dev/null 2>&1 || true
    gh run rerun "$id" --failed
  done
  sleep 60
}

wait_for_registration
attempt=0
until gh pr checks "$PR_URL" --required --watch --interval 15; do
  failures=$(failed_checks)
  report_failure "$attempt" "$failures"
  if [ "$attempt" -ge "$MAX_RERUNS" ]; then
    echo "Required checks still failing after $MAX_RERUNS re-runs."
    exit 1
  fi
  attempt=$((attempt + 1))
  echo "Re-running failed jobs (re-run $attempt of $MAX_RERUNS)…"
  rerun_failed "$failures"
done
[ "$attempt" -gt 0 ] && note_recovery "$attempt"
echo "All required checks passed."
