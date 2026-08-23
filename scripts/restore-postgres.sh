#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/require-staging-env.sh"

resolve_compose_postgres_identity
POSTGRES_USER="$COGENTIA_COMPOSE_POSTGRES_USER"
POSTGRES_DB="$COGENTIA_COMPOSE_POSTGRES_DB"
compose=("$SCRIPT_DIR/compose.sh" --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml)
backup_file="${1:-}"

if [ -z "$backup_file" ] || [ ! -f "$backup_file" ]; then
  echo "Usage: scripts/restore-postgres.sh <backup.dump>" >&2
  exit 2
fi

backup_dir="$(cd "$(dirname "$backup_file")" && pwd -P)"
backup_file="$backup_dir/$(basename "$backup_file")"
cd "$ROOT"

running_postgres="$("${compose[@]}" ps --status running --services 2>/dev/null | awk '$0 == "postgres" { print }')"
if [ -z "$running_postgres" ]; then
  echo "PostgreSQL service is not running; restore requires the existing postgres-data volume to stay attached." >&2
  echo "Start only PostgreSQL and wait for it to become healthy:" >&2
  echo "  $SCRIPT_DIR/compose.sh --env-file $COGENTIA_RESOLVED_ENV_FILE -f docker-compose.staging.yml up -d postgres" >&2
  exit 1
fi
if ! "${compose[@]}" exec -T postgres pg_isready --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" >/dev/null; then
  echo "PostgreSQL service is running but not ready; wait for its health check before restoring." >&2
  exit 1
fi

"${compose[@]}" exec -T postgres pg_restore --list <"$backup_file" >/dev/null

backend_states="$("${compose[@]}" ps -a --format '{{.State}}' backend 2>/dev/null || true)"
unsafe_backend_states="$(printf '%s\n' "$backend_states" | awk 'NF && $0 !~ /^(exited|stopped)$/ { print }')"
if [ -n "$unsafe_backend_states" ]; then
  echo "Refusing to restore because backend is not fully stopped. Observed container state(s):" >&2
  printf '%s\n' "$unsafe_backend_states" >&2
  echo "Stop backend and verify every backend container is exited/stopped:" >&2
  echo "  $SCRIPT_DIR/compose.sh --env-file $COGENTIA_RESOLVED_ENV_FILE -f docker-compose.staging.yml stop backend" >&2
  exit 1
fi

echo "WARNING: this will replace all objects in PostgreSQL database '$POSTGRES_DB'."
printf "Type RESTORE to continue: "
read -r confirmation
if [ "$confirmation" != "RESTORE" ]; then
  echo "Restore cancelled."
  exit 1
fi

rollback_backup_dir="${RESTORE_ROLLBACK_BACKUP_DIR:-$ROOT/backend/backups}"
mkdir -p "$rollback_backup_dir"
rollback_backup_dir="$(cd "$rollback_backup_dir" && pwd -P)"
rollback_backup="$rollback_backup_dir/cogentia-pre-restore-$(date +%Y%m%d-%H%M%S)-$$.dump"
umask 077

cleanup_failed_rollback_backup() {
  rm -f "$rollback_backup"
}
trap cleanup_failed_rollback_backup ERR

if ! "${compose[@]}" exec -T postgres \
  pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
  --format=custom --no-owner --no-privileges >"$rollback_backup"; then
  cleanup_failed_rollback_backup
  trap - ERR
  echo "Refusing to reset public: fresh rollback backup of the current target database failed." >&2
  exit 1
fi
if [ ! -s "$rollback_backup" ] || ! "${compose[@]}" exec -T postgres pg_restore --list <"$rollback_backup" >/dev/null; then
  cleanup_failed_rollback_backup
  trap - ERR
  echo "Refusing to reset public: fresh rollback backup is empty or failed pg_restore --list validation." >&2
  exit 1
fi
trap - ERR
echo "Fresh rollback backup written and verified: $rollback_backup"

# An archive only knows about objects that existed when it was created. Reset the
# whole application schema first so tables introduced after an old backup cannot
# survive and contaminate the restored state.
"${compose[@]}" exec -T postgres \
  psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --set=ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid();
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public AUTHORIZATION CURRENT_USER;
SQL

if ! "${compose[@]}" exec -T postgres \
  pg_restore --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
  --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction <"$backup_file"; then
  echo "PostgreSQL restore failed. The pg_restore transaction was rolled back; because public was reset first, the target public schema is empty rather than partially restored." >&2
  echo "Keep backend stopped. The verified pre-restore rollback archive is: $rollback_backup" >&2
  echo "Repair or replace the incoming archive, or restore the rollback archive above." >&2
  exit 1
fi

echo "PostgreSQL restore completed: $backup_file"
echo "Pre-restore rollback backup retained: $rollback_backup"
