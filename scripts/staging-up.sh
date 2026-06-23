#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$ROOT"

. scripts/require-staging-env.sh

scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml up -d --build
scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml ps
