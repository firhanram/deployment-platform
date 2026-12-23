#!/usr/bin/env bash
# Run by GitHub Actions over Tailscale SSH with the merged commit's SHA.
# The body is in a function so bash has read all of it before git rewrites this file.
set -euo pipefail

main() {
  local sha="${1:-}"
  if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Expected a full commit SHA, got: $sha" >&2
    exit 2
  fi

  cd /opt/deployment-platform
  git fetch --quiet origin main
  if ! git merge-base --is-ancestor "$sha" origin/main; then
    echo "$sha is not on origin/main" >&2
    exit 2
  fi
  git merge --ff-only "$sha"

  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  pnpm install --frozen-lockfile
  pnpm --filter @dp/agent build

  sudo -n /usr/bin/systemctl restart dp-agent
  sleep 5
  if ! systemctl is-active --quiet dp-agent; then
    journalctl -u dp-agent -n 50 --no-pager || true
    exit 1
  fi
  echo "dp-agent is running $(git rev-parse --short HEAD)"
  exit 0
}

main "$@"
