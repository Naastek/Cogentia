#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ "${CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE:-}" != "YES" ]; then
  echo "Set CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE=YES only after a verified PostgreSQL backup." >&2
  exit 2
fi

. "$SCRIPT_DIR/resolve-deploy-env.sh"

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  -e CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE=YES \
  backend npm run maintenance:apply-sales-attribution-roles
