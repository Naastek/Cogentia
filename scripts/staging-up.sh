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
  echo "Direct staging startup is refused; use scripts/staging-release-up.sh with the full commit SHA and release scope." >&2
  exit 64
fi

scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml up -d --build
scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml ps
