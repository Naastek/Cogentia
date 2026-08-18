#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ "${CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL:-}" != "YES" ]; then
  echo "Set CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL=YES only after a verified PostgreSQL backup." >&2
  exit 2
fi
if ! [[ "${EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT:-}" =~ ^[0-9]+$ ]]; then
  echo "Set EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT to the exact reviewed missing-row count." >&2
  exit 2
fi

. "$SCRIPT_DIR/resolve-deploy-env.sh"

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  -e CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL=YES \
  -e EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT="$EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT" \
  backend npm run maintenance:backfill-outbound-line-regions
