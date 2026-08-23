#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/require-staging-env.sh"
. "$SCRIPT_DIR/maintenance-script-safety.sh"

deployment_id="$(strip_env_value "$(read_env_file_value COGENTIA_DEPLOYMENT_ID)")"
project_name="$(strip_env_value "$(read_env_file_value COMPOSE_PROJECT_NAME)")"
if [ "$deployment_id" != "cogentia" ]; then
  echo "COGENTIA_DEPLOYMENT_ID must be exactly cogentia." >&2
  exit 2
fi
case "$project_name" in
  cogentia-local|cogentia-staging) ;;
  *)
    echo "Legacy data repair is allowed only for cogentia-local or cogentia-staging." >&2
    exit 2
    ;;
esac

prepare_maintenance_execution CONFIRM_LEGACY_DATA_REPAIR YES_REPAIR_LEGACY_DATA "$@"
trap cleanup_maintenance_execution EXIT
MAINTENANCE_EXEC_ENV+=(
  -e "COGENTIA_DEPLOYMENT_ID=$deployment_id"
  -e "COMPOSE_PROJECT_NAME=$project_name"
  -e "LEGACY_DATA_REPAIR_TARGET=$project_name"
)

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  ${MAINTENANCE_EXEC_ENV[@]+"${MAINTENANCE_EXEC_ENV[@]}"} \
  backend npm run maintenance:repair-legacy-data ${MAINTENANCE_NODE_ARGS[@]+"${MAINTENANCE_NODE_ARGS[@]}"}
