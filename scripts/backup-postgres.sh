#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/require-staging-env.sh"

BACKUP_DIR="${BACKUP_DIR:-$ROOT/backend/backups}"
resolve_compose_postgres_identity
POSTGRES_USER="$COGENTIA_COMPOSE_POSTGRES_USER"
POSTGRES_DB="$COGENTIA_COMPOSE_POSTGRES_DB"
compose=("$SCRIPT_DIR/compose.sh" --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml)
timestamp="$(date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/cogentia-$timestamp.dump"

cd "$ROOT"
mkdir -p "$BACKUP_DIR"
umask 077

cleanup_failed_backup() {
  rm -f "$target"
}
trap cleanup_failed_backup ERR

# Compose exec uses docker exec against the running, healthy PostgreSQL service.
"${compose[@]}" exec -T postgres \
  pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom --no-owner --no-privileges >"$target"

test -s "$target"
# Validate the bytes after they have landed on the host, not the live database stream.
"${compose[@]}" exec -T postgres pg_restore --list <"$target" >/dev/null

trap - ERR
echo "PostgreSQL backup written and verified: $target"
