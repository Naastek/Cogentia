#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"
. "$SCRIPT_DIR/maintenance-script-safety.sh"
prepare_maintenance_execution CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL YES "$@"
if [ "$MAINTENANCE_APPLY" = true ] && ! [[ "${EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT:-}" =~ ^[0-9]+$ ]]; then
  echo "Set EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT to the exact reviewed missing-row count." >&2
  exit 2
fi
trap cleanup_maintenance_execution EXIT

region_count_env=()
if [ -n "${EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT:-}" ]; then
  region_count_env=(-e "EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT=$EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT")
fi

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  ${MAINTENANCE_EXEC_ENV[@]+"${MAINTENANCE_EXEC_ENV[@]}"} \
  ${region_count_env[@]+"${region_count_env[@]}"} \
  backend npm run maintenance:backfill-outbound-line-regions ${MAINTENANCE_NODE_ARGS[@]+"${MAINTENANCE_NODE_ARGS[@]}"}
