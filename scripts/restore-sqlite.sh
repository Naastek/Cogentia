#!/usr/bin/env bash
set -euo pipefail

# Restore a SQLite database from a backup produced by scripts/backup-sqlite.sh.
#
# IMPORTANT: stop the backend before running this so nothing is connected to the
# database file (restoring a live WAL-mode database can corrupt it). For the
# Docker staging deployment use scripts/staging-down.sh first.
#
# Usage: scripts/restore-sqlite.sh <backup-file> [target-db-path]

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_FILE="${1:-}"
DB_PATH="${2:-${DB_PATH:-$ROOT/backend/data/staging.sqlite}}"

if [ -z "$BACKUP_FILE" ]; then
  echo "Usage: scripts/restore-sqlite.sh <backup-file> [target-db-path]" >&2
  exit 1
fi
if [ ! -f "$BACKUP_FILE" ]; then
  echo "Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi
if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "sqlite3 is required to verify and restore the backup." >&2
  exit 1
fi

# 1) Never restore a corrupt backup over good data.
integrity="$(sqlite3 "$BACKUP_FILE" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
if [ "$integrity" != "ok" ]; then
  echo "Refusing to restore: backup failed integrity_check (result: ${integrity:-empty}): $BACKUP_FILE" >&2
  exit 1
fi

mkdir -p "$(dirname "$DB_PATH")"

# 2) Move the current database aside (non-destructive) instead of overwriting it,
#    so a mistaken restore is always reversible. Include WAL/SHM sidecars.
timestamp="$(date +%Y%m%d-%H%M%S)"
if [ -f "$DB_PATH" ]; then
  safety_dir="$(dirname "$DB_PATH")/pre-restore-$timestamp"
  mkdir -p "$safety_dir"
  for suffix in "" "-wal" "-shm"; do
    if [ -f "${DB_PATH}${suffix}" ]; then
      mv "${DB_PATH}${suffix}" "$safety_dir/"
    fi
  done
  echo "Current database moved aside to $safety_dir"
fi

# 3) Restore and verify the result.
cp "$BACKUP_FILE" "$DB_PATH"
restored_integrity="$(sqlite3 "$DB_PATH" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
if [ "$restored_integrity" != "ok" ]; then
  echo "Restored database failed integrity_check (result: ${restored_integrity:-empty}). Investigate before starting the service." >&2
  exit 1
fi

echo "Restore complete and verified (integrity_check=ok): $DB_PATH"
echo "Start the service again (e.g. scripts/staging-up.sh) when ready."
