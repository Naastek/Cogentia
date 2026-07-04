#!/usr/bin/env bash
set -euo pipefail

# Restore a SQLite database from a backup produced by scripts/backup-sqlite.sh.
#
# IMPORTANT: stop the backend before running this so nothing is connected to the
# database file. For the Docker deployment use scripts/staging-down.sh first.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MODE="local"

usage() {
  cat <<'USAGE'
Usage: scripts/restore-sqlite.sh [--local|--docker] <backup-file> [target-db-path]

Local mode restores to DB_PATH or backend/data/staging.sqlite and refuses to run
when lsof shows an open DB/WAL/SHM file. Docker mode restores into the Compose
sqlite-data volume only after docker compose ps shows no running backend service.
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --local)
      MODE="local"
      shift
      ;;
    --docker)
      MODE="docker"
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      break
      ;;
  esac
done

BACKUP_FILE="${1:-}"
DB_PATH="${2:-${DB_PATH:-$ROOT/backend/data/staging.sqlite}}"

if [ -z "$BACKUP_FILE" ]; then
  usage >&2
  exit 1
fi
if [ ! -f "$BACKUP_FILE" ]; then
  echo "Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

backup_dir="$(cd "$(dirname "$BACKUP_FILE")" && pwd -P)"
backup_base="$(basename "$BACKUP_FILE")"
BACKUP_FILE="$backup_dir/$backup_base"

verify_local_stopped() {
  local watched=()
  for suffix in "" "-wal" "-shm"; do
    if [ -e "${DB_PATH}${suffix}" ]; then
      watched+=("${DB_PATH}${suffix}")
    fi
  done

  if [ "${#watched[@]}" -eq 0 ]; then
    return 0
  fi

  if ! command -v lsof >/dev/null 2>&1; then
    echo "lsof is required to verify the local SQLite database is stopped before restore." >&2
    exit 1
  fi

  if lsof -- "${watched[@]}" >/dev/null 2>&1; then
    echo "Refusing to restore: a process still has the target SQLite database open:" >&2
    lsof -- "${watched[@]}" >&2 || true
    exit 1
  fi
}

restore_local() {
  if ! command -v sqlite3 >/dev/null 2>&1; then
    echo "sqlite3 is required to verify and restore the backup in local mode." >&2
    exit 1
  fi

  local integrity
  integrity="$(sqlite3 "$BACKUP_FILE" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
  if [ "$integrity" != "ok" ]; then
    echo "Refusing to restore: backup failed integrity_check (result: ${integrity:-empty}): $BACKUP_FILE" >&2
    exit 1
  fi

  verify_local_stopped

  mkdir -p "$(dirname "$DB_PATH")"

  local timestamp
  timestamp="$(date +%Y%m%d-%H%M%S)"
  if [ -f "$DB_PATH" ]; then
    local safety_dir
    safety_dir="$(dirname "$DB_PATH")/pre-restore-$timestamp"
    mkdir -p "$safety_dir"
    for suffix in "" "-wal" "-shm"; do
      if [ -f "${DB_PATH}${suffix}" ]; then
        mv "${DB_PATH}${suffix}" "$safety_dir/"
      fi
    done
    echo "Current database moved aside to $safety_dir"
  fi

  cp "$BACKUP_FILE" "$DB_PATH"
  local restored_integrity
  restored_integrity="$(sqlite3 "$DB_PATH" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
  if [ "$restored_integrity" != "ok" ]; then
    echo "Restored database failed integrity_check (result: ${restored_integrity:-empty}). Investigate before starting the service." >&2
    exit 1
  fi

  echo "Restore complete and verified (integrity_check=ok): $DB_PATH"
  echo "Start the service again (e.g. scripts/staging-up.sh) when ready."
}

verify_docker_backend_stopped() {
  cd "$ROOT"
  . "$SCRIPT_DIR/resolve-deploy-env.sh"

  "$SCRIPT_DIR/check-sqlite-volume-drift.sh"

  local running_backend
  running_backend="$(scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml ps --status running --services 2>/dev/null | awk '$0 == "backend" { print }')"
  if [ -n "$running_backend" ]; then
    echo "Refusing to restore: docker compose reports the backend service is still running." >&2
    echo "Run scripts/staging-down.sh first, then retry the restore." >&2
    exit 1
  fi
}

restore_docker() {
  verify_docker_backend_stopped

  local timestamp
  timestamp="$(date +%Y%m%d-%H%M%S)"

  scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml run -T --rm --no-deps --entrypoint sh -v "$BACKUP_FILE:/tmp/cogentia-restore-source.sqlite:ro" backend -s -- "$timestamp" <<'SH'
set -eu

timestamp="$1"
backup_file="/tmp/cogentia-restore-source.sqlite"
db_path="${DB_PATH:-/data/staging.sqlite}"

verify_sqlite() {
  target="$1"
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "$target" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1
  else
    node --disable-warning=ExperimentalWarning --input-type=module - "$target" <<'NODE'
import { DatabaseSync } from 'node:sqlite';

const [dbPath] = process.argv.slice(2);
const db = new DatabaseSync(dbPath);
const row = db.prepare('PRAGMA integrity_check;').get();
db.close();
console.log(row ? Object.values(row)[0] : '');
NODE
  fi
}

integrity="$(verify_sqlite "$backup_file")"
if [ "$integrity" != "ok" ]; then
  echo "Refusing to restore: backup failed integrity_check (result: ${integrity:-empty}): $backup_file" >&2
  exit 1
fi

mkdir -p "$(dirname "$db_path")"

if [ -f "$db_path" ]; then
  safety_dir="$(dirname "$db_path")/pre-restore-$timestamp"
  mkdir -p "$safety_dir"
  for suffix in "" "-wal" "-shm"; do
    if [ -f "${db_path}${suffix}" ]; then
      mv "${db_path}${suffix}" "$safety_dir/"
    fi
  done
  echo "Current database moved aside inside sqlite-data volume to $safety_dir"
fi

cp "$backup_file" "$db_path"

restored_integrity="$(verify_sqlite "$db_path")"
if [ "$restored_integrity" != "ok" ]; then
  echo "Restored database failed integrity_check (result: ${restored_integrity:-empty}). Investigate before starting the service." >&2
  exit 1
fi

echo "Docker restore complete and verified (integrity_check=ok): $db_path"
SH

  echo "Start the service again (e.g. scripts/staging-up.sh) when ready."
}

case "$MODE" in
  local)
    restore_local
    ;;
  docker)
    restore_docker
    ;;
  *)
    echo "Unknown restore mode: $MODE" >&2
    usage >&2
    exit 1
    ;;
esac
