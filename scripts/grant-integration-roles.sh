#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"
. "$SCRIPT_DIR/maintenance-script-safety.sh"
prepare_maintenance_execution CONFIRM_INTEGRATION_PERMISSION_GRANT YES "$@"
trap cleanup_maintenance_execution EXIT

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  ${MAINTENANCE_EXEC_ENV[@]+"${MAINTENANCE_EXEC_ENV[@]}"} \
  backend npm run maintenance:grant-integration-roles ${MAINTENANCE_NODE_ARGS[@]+"${MAINTENANCE_NODE_ARGS[@]}"}
