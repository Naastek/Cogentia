#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$ROOT"

. scripts/require-staging-env.sh

if [ "$compose_project_name" = "cogentia-staging" ]; then
  if [ -z "${COGENTIA_RELEASE_SHA:-}" ]; then
    echo "COGENTIA_RELEASE_SHA is required for cogentia-staging; use scripts/staging-release-up.sh with the full commit SHA." >&2
    exit 64
  fi
  if git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "Direct staging startup from a mutable Git worktree is refused; use scripts/staging-release-up.sh with the full commit SHA." >&2
    exit 64
  fi
  release_marker="$ROOT/.cogentia-release-sha"
  if [ ! -f "$release_marker" ]; then
    echo "Immutable release archive marker is missing; refusing cogentia-staging startup." >&2
    exit 64
  fi
  archived_sha="$(tr -d '\r\n' < "$release_marker")"
  if ! [[ "$archived_sha" =~ ^[0-9a-f]{40}$ ]] || [ "$archived_sha" != "$COGENTIA_RELEASE_SHA" ]; then
    echo "Immutable release archive SHA does not match COGENTIA_RELEASE_SHA." >&2
    exit 64
  fi
fi

scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml up -d --build
scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml ps
