#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT="$DEFAULT_ROOT"
MODE="${COGENTIA_BACKUP_MODE:-auto}"

usage() {
  cat <<'USAGE'
Usage: scripts/backup-sqlite.sh [--local|--docker] [repo-root]

Creates an online SQLite backup and verifies PRAGMA integrity_check.
Default auto mode keeps local behavior when DB_PATH exists, otherwise uses the
Docker Compose backend container and sqlite-data volume.

Environment:
  DB_PATH              Local SQLite path (default: backend/data/staging.sqlite)
  BACKUP_DIR           Host backup directory (default: backend/backups)
  COGENTIA_DEPLOY_ENV  Docker deploy env file used by scripts/resolve-deploy-env.sh
  DOCKER_DB_PATH       Optional DB path inside the backend container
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
      ROOT="$1"
      shift
      if [ "$#" -gt 0 ]; then
        echo "Unexpected extra arguments: $*" >&2
        usage >&2
        exit 1
      fi
      ;;
  esac
done

case "$ROOT" in
  /*) ;;
  *) ROOT="$PWD/$ROOT" ;;
esac

DB_PATH="${DB_PATH:-$ROOT/backend/data/staging.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backend/backups}"
timestamp="$(date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/staging-$timestamp.sqlite"

backup_local() {
  if [ ! -f "$DB_PATH" ]; then
    echo "SQLite DB not found: $DB_PATH" >&2
    exit 1
  fi

  mkdir -p "$BACKUP_DIR"

  if ! command -v sqlite3 >/dev/null 2>&1; then
    echo "sqlite3 is required for local WAL-mode database backup. Use --docker for Docker volume deployments." >&2
    exit 1
  fi

  sqlite3 "$DB_PATH" <<SQL
.backup '$target'
SQL

  integrity="$(sqlite3 "$target" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
  if [ "$integrity" != "ok" ]; then
    echo "Backup integrity check FAILED for $target (result: ${integrity:-empty}). Removing corrupt backup." >&2
    rm -f "$target"
    exit 1
  fi

  echo "SQLite backup written and verified (integrity_check=ok): $target"
}

backup_docker() {
  cd "$ROOT"
  . "$SCRIPT_DIR/resolve-deploy-env.sh"

  mkdir -p "$BACKUP_DIR"

  local container_db_path="${DOCKER_DB_PATH:-}"
  if [ -z "$container_db_path" ]; then
    container_db_path="$(scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml exec -T backend printenv DB_PATH 2>/dev/null | tr -d '\r' || true)"
  fi
  container_db_path="${container_db_path:-/data/staging.sqlite}"

  local container_target="/tmp/cogentia-backup-$timestamp.sqlite"

  scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml exec -T backend sh -s -- "$container_db_path" "$container_target" <<'SH'
set -eu

db_path="$1"
target="$2"

if [ ! -f "$db_path" ]; then
  echo "SQLite DB not found inside backend container: $db_path" >&2
  exit 1
fi

rm -f "$target"

if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$db_path" ".backup '$target'"
  integrity="$(sqlite3 "$target" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
else
  node --disable-warning=ExperimentalWarning --input-type=module - "$db_path" "$target" <<'NODE'
import { DatabaseSync, backup } from 'node:sqlite';

const [dbPath, targetPath] = process.argv.slice(2);
const source = new DatabaseSync(dbPath);
await backup(source, targetPath);
source.close();

const copied = new DatabaseSync(targetPath);
const row = copied.prepare('PRAGMA integrity_check;').get();
copied.close();
const integrity = row ? Object.values(row)[0] : undefined;

if (integrity !== 'ok') {
  console.error(`Backup integrity check FAILED for ${targetPath} (result: ${integrity || 'empty'}).`);
  process.exit(1);
}
NODE
  integrity="ok"
fi

if [ "$integrity" != "ok" ]; then
  echo "Backup integrity check FAILED for $target (result: ${integrity:-empty})." >&2
  rm -f "$target"
  exit 1
fi
SH

  scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml cp "backend:$container_target" "$target"
  scripts/compose.sh --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f docker-compose.staging.yml exec -T backend rm -f "$container_target" >/dev/null 2>&1 || true

  echo "SQLite Docker backup written and verified (integrity_check=ok): $target"
}

if [ "$MODE" = "auto" ]; then
  if [ -f "$DB_PATH" ]; then
    MODE="local"
  else
    MODE="docker"
  fi
fi

case "$MODE" in
  local)
    backup_local
    ;;
  docker)
    backup_docker
    ;;
  *)
    echo "Unknown backup mode: $MODE" >&2
    usage >&2
    exit 1
    ;;
esac
