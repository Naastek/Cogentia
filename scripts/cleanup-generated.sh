#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(pwd)}"
cd "$ROOT"

echo "Cleaning generated artifacts from repo root: $ROOT"

rm -rf frontend/node_modules
rm -rf frontend/dist
rm -rf backend/node_modules
rm -rf backend/dist
rm -rf __MACOSX
find . -name ".DS_Store" -type f -delete

echo "Cleanup complete."
