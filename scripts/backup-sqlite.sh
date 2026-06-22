#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DB_PATH="${DB_PATH:-$ROOT/backend/data/staging.sqlite}"
BACKUP_DIR="$ROOT/backend/backups"

if [ ! -f "$DB_PATH" ]; then
  echo "SQLite DB not found: $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

timestamp="$(date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/staging-$timestamp.sqlite"

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "sqlite3 is required so WAL-mode databases can be backed up safely." >&2
  exit 1
fi

sqlite3 "$DB_PATH" <<SQL
.backup '$target'
SQL

# A backup you cannot restore is worthless. Verify the copy is a structurally
# sound SQLite database before trusting it.
integrity="$(sqlite3 "$target" 'PRAGMA integrity_check;' 2>/dev/null | head -n 1)"
if [ "$integrity" != "ok" ]; then
  echo "Backup integrity check FAILED for $target (result: ${integrity:-empty}). Removing corrupt backup." >&2
  rm -f "$target"
  exit 1
fi

echo "SQLite backup written and verified (integrity_check=ok): $target"
