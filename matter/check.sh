#!/usr/bin/env bash
# The fast checks, from any clone: installs what is missing, then `vp run check:changed --fast`.
# matter/hooks/cloud-stop.sh runs it in cloud sessions. Elsewhere call check:changed directly.
set -euo pipefail
cd "$(dirname "$0")/.."

# check:changed compares with origin/main, which a shallow or single-branch clone does not have.
if ! git merge-base HEAD origin/main > /dev/null 2>&1; then
  shallow=()
  [ "$(git rev-parse --is-shallow-repository)" = true ] && shallow=(--unshallow)
  git fetch --quiet "${shallow[@]}" origin +refs/heads/main:refs/remotes/origin/main
fi

# A session that only answered a question has nothing to install or check.
if git diff --quiet "$(git merge-base HEAD origin/main)" &&
  [ -z "$(git ls-files --others --exclude-standard)" ]; then
  echo "No changes against origin/main."
  exit 0
fi

if ! command -v vp > /dev/null; then
  npm install --global --silent "vite-plus@$(sed -n 's/^ *vite-plus: *//p' pnpm-workspace.yaml | head -1)"
fi
vp i --frozen-lockfile
vp run check:changed --fast
