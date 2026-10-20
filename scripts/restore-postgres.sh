#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/require-staging-env.sh"

resolve_compose_postgres_identity
POSTGRES_USER="$COGENTIA_COMPOSE_POSTGRES_USER"
POSTGRES_DB="$COGENTIA_COMPOSE_POSTGRES_DB"
compose=("$SCRIPT_DIR/compose.sh" --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml)
backup_file="${1:-}"
allow_unverified=false
if [ "$#" -gt 1 ]; then
  if [ "$#" -eq 2 ] && [ "$2" = --allow-unverified-archive ]; then allow_unverified=true
  else echo "Unknown restore arguments" >&2; exit 2; fi
fi

if [ -z "$backup_file" ] || [ ! -f "$backup_file" ]; then
  echo "Usage: scripts/restore-postgres.sh <backup.dump> [--allow-unverified-archive]" >&2
  exit 2
fi

backup_dir="$(cd "$(dirname "$backup_file")" && pwd -P)"
backup_file="$backup_dir/$(basename "$backup_file")"
cd "$ROOT"
if [ -f "$backup_file.sha256" ]; then
  node "$SCRIPT_DIR/backup-integrity.mjs" verify "$backup_file"
elif [ "$allow_unverified" = true ]; then
  echo "WARNING: explicitly accepting archive without checksum: $backup_file" >&2
else
  echo "Missing archive .sha256; refusing restore. Legacy archives require --allow-unverified-archive." >&2
  exit 1
fi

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
# Budget rollback dump plus incoming archive expansion, with a 1 GiB reserve.
database_bytes="$("${compose[@]}" exec -T postgres psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" -Atc 'SELECT pg_database_size(current_database())')"
archive_bytes="$(wc -c < "$backup_file" | tr -d ' ')"
case "$database_bytes:$archive_bytes" in *[!0-9:]*|:*|*:) echo "Cannot determine restore space budget" >&2; exit 1;; esac
required_kb=$(( (database_bytes * 2 + archive_bytes * 3) / 1024 + 1048576 ))
local_free="$(df -Pk "$rollback_backup_dir" | awk 'END {print $4}')"
database_free="$("${compose[@]}" exec -T postgres sh -c 'df -Pk "${PGDATA:-/var/lib/postgresql/data}"' | awk 'END {print $4}')"
for available in "$local_free" "$database_free"; do
  case "$available" in ''|*[!0-9]*) echo "Cannot determine free disk space" >&2; exit 1;; esac
  [ "$available" -ge "$required_kb" ] || { echo "Insufficient restore/rollback disk space" >&2; exit 1; }
done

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
postgres_version="$("${compose[@]}" exec -T postgres psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" -Atc 'SHOW server_version')"
node "$SCRIPT_DIR/backup-integrity.mjs" write "$rollback_backup" "$postgres_version" "$POSTGRES_USER" "$POSTGRES_DB"
node "$SCRIPT_DIR/backup-integrity.mjs" verify "$rollback_backup"
echo "Fresh rollback backup written and verified: $rollback_backup"

reset_public() {
  "${compose[@]}" exec -T postgres psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --set=ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid();
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public AUTHORIZATION CURRENT_USER;
SQL
}
restore_archive() {
  "${compose[@]}" exec -T postgres pg_restore --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
    --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction <"$1"
}
rollback_after_failure() {
  trap - ERR INT TERM
  echo "Restore failed; attempting verified rollback exactly once. Keep backend stopped." >&2
  if node "$SCRIPT_DIR/backup-integrity.mjs" verify "$rollback_backup" &&
    "${compose[@]}" exec -T postgres pg_restore --list <"$rollback_backup" >/dev/null &&
    reset_public && restore_archive "$rollback_backup"; then
    echo "Automatic rollback succeeded: $rollback_backup. Original restore remains FAILED." >&2
  else
    echo "CRITICAL: automatic rollback FAILED. Keep backend stopped; manual recovery required from $rollback_backup." >&2
  fi
  exit 1
}
# Recheck incoming bytes immediately before the destructive boundary.
if [ -f "$backup_file.sha256" ]; then node "$SCRIPT_DIR/backup-integrity.mjs" verify "$backup_file"; fi
trap rollback_after_failure ERR INT TERM
reset_public
restore_archive "$backup_file"
trap - ERR INT TERM
echo "PostgreSQL restore completed: $backup_file"
echo "Pre-restore rollback backup retained: $rollback_backup"
