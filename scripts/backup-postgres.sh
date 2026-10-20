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
umask 077
mkdir -p "$BACKUP_DIR"
# Never overwrite an existing recovery point.
set -o noclobber
backup_lock="$BACKUP_DIR/.retention.lock"
mkdir "$backup_lock" || { echo "Backup/retention operation already active; refusing." >&2; exit 1; }
trap 'rmdir "$backup_lock"' EXIT

cleanup_failed_backup() {
  rm -f "$target"
}
: > "$target"
trap cleanup_failed_backup ERR

# Compose exec uses docker exec against the running, healthy PostgreSQL service.
"${compose[@]}" exec -T postgres \
  pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom --no-owner --no-privileges >|"$target"

test -s "$target"
# Validate the bytes after they have landed on the host, not the live database stream.
"${compose[@]}" exec -T postgres pg_restore --list <"$target" >/dev/null

postgres_version="$("${compose[@]}" exec -T postgres psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" -Atc 'SHOW server_version')"
node "$SCRIPT_DIR/backup-integrity.mjs" write "$target" "$postgres_version" "$POSTGRES_USER" "$POSTGRES_DB"
# Once validated, preserve the local archive even if encryption/remote copy fails.
trap - ERR
remote_target="${BACKUP_REMOTE_TARGET:-$(read_effective_env_value BACKUP_REMOTE_TARGET)}"
remote_required="${BACKUP_REMOTE_REQUIRED:-$(read_effective_env_value BACKUP_REMOTE_REQUIRED)}"
encryption_key="${BACKUP_ENCRYPTION_KEY_FILE:-$(read_effective_env_value BACKUP_ENCRYPTION_KEY_FILE)}"
case "$remote_required" in ''|true|false) ;; *) echo "BACKUP_REMOTE_REQUIRED must be true or false; local archive retained." >&2; exit 1;; esac
transfer=("$target" "$target.sha256" "$target.manifest.json")
if [ -n "$encryption_key" ]; then
  [ -s "$encryption_key" ] || { echo "Encryption key file missing or empty; local backup retained." >&2; exit 1; }
  gpg --batch --no-tty --pinentry-mode loopback --passphrase-file "$encryption_key" --symmetric --cipher-algo AES256 --output "$target.gpg" "$target"
  node "$SCRIPT_DIR/backup-integrity.mjs" encrypted "$target.gpg" "$postgres_version" "$POSTGRES_USER" "$POSTGRES_DB"
  # Never send plaintext when encryption was requested.
  transfer=("$target.gpg" "$target.gpg.sha256" "$target.gpg.manifest.json" "$target.sha256" "$target.manifest.json")
fi
if [ -n "$remote_target" ]; then
  if ! rsync --archive --checksum -- "${transfer[@]}" "$remote_target"; then
    echo "Remote backup copy failed; local verified archive retained: $target" >&2
    [ "$remote_required" != true ] || exit 1
  fi
elif [ "$remote_required" = true ]; then
  echo "BACKUP_REMOTE_REQUIRED=true requires BACKUP_REMOTE_TARGET; local archive retained." >&2
  exit 1
fi
echo "PostgreSQL backup written and verified: $target"
