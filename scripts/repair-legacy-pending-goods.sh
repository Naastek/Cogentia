#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"
. "$SCRIPT_DIR/maintenance-script-safety.sh"
prepare_maintenance_execution CONFIRM_PENDING_GOODS_REPAIR YES "$@"
trap cleanup_maintenance_execution EXIT

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  ${MAINTENANCE_EXEC_ENV[@]+"${MAINTENANCE_EXEC_ENV[@]}"} \
  -e PENDING_STATUS_BACKFILL_CODES="${PENDING_STATUS_BACKFILL_CODES:-}" \
  -e EXPECTED_PENDING_STATUS_BACKFILL_COUNT="${EXPECTED_PENDING_STATUS_BACKFILL_COUNT:-}" \
  backend npm run maintenance:repair-legacy-pending-goods ${MAINTENANCE_NODE_ARGS[@]+"${MAINTENANCE_NODE_ARGS[@]}"}
