#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ "${CONFIRM_PENDING_GOODS_OWNER_REPAIR:-}" != "YES" ]; then
  echo "Set CONFIRM_PENDING_GOODS_OWNER_REPAIR=YES only after a verified PostgreSQL backup." >&2
  exit 2
fi

. "$SCRIPT_DIR/resolve-deploy-env.sh"

"$SCRIPT_DIR/compose.sh" \
  --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
  -f "$ROOT/docker-compose.staging.yml" \
  exec -T \
  -e CONFIRM_PENDING_GOODS_OWNER_REPAIR=YES \
  -e PENDING_GOODS_OWNER_REPAIR_CODES="${PENDING_GOODS_OWNER_REPAIR_CODES:-}" \
  -e EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT="${EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT:-}" \
  -e PENDING_GOODS_OWNER_ID="${PENDING_GOODS_OWNER_ID:-}" \
  backend npm run maintenance:repair-pending-goods-owners
