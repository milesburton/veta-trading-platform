#!/usr/bin/env bash
# Prints "true" when GHCR's gateway:latest was built from a main commit newer
# than the given SHA, otherwise "false". CI runs on main run in parallel (one
# concurrency group per SHA), so an older run can reach its publish step after
# a newer one: it must then push its :<sha> tags only and leave :latest alone.
# Any lookup failure prints "false", which keeps the old behaviour.
#
# Usage: scripts/latest-superseded.sh <commit-sha>
# Needs: GITHUB_REPOSITORY, GH_TOKEN (for gh api), docker buildx, jq.
set -euo pipefail

sha="${1:?usage: latest-superseded.sh <commit-sha>}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must be set}"

published=$(docker buildx imagetools inspect "ghcr.io/${repo}/gateway:latest" --format '{{json .Image}}' 2>/dev/null |
  jq -r '.config.Env[]? | select(startswith("COMMIT_SHA=")) | sub("^COMMIT_SHA="; "")' 2>/dev/null |
  head -n1) || published=""

if [[ -z "$published" || "$published" == "$sha" ]]; then
  echo false
  exit 0
fi

# "ahead" means the published commit descends from ours, so ours is older.
status=$(gh api "repos/${repo}/compare/${sha}...${published}" --jq .status 2>/dev/null) || status=""
if [[ "$status" == "ahead" ]]; then
  echo true
else
  echo false
fi
