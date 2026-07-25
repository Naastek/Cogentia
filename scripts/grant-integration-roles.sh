#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ "${CONFIRM_INTEGRATION_PERMISSION_GRANT:-}" != "YES" ]; then
  echo "Set CONFIRM_INTEGRATION_PERMISSION_GRANT=YES after a verified PostgreSQL backup." >&2
  exit 2
fi

. "$SCRIPT_DIR/resolve-deploy-env.sh"

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  -e CONFIRM_INTEGRATION_PERMISSION_GRANT=YES \
  backend npm run maintenance:grant-integration-roles
