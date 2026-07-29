#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(pwd)}"
cd "$ROOT"

if [ -d "frontend" ]; then
  echo "== Frontend install/check =="
  cd frontend
  if [ -f package-lock.json ]; then npm ci; else npm install; fi
  cd ..
  echo "== Architecture verification =="
  node --test scripts/verify-architecture.test.mjs
  node scripts/verify-architecture.mjs
  echo "== UI system contract verification =="
  node --test scripts/verify-ui-contract.test.mjs
  node scripts/verify-ui-contract.mjs
  cd frontend
  npm run typecheck
  npm run test
  npm run build
  npm run lint
  npm audit
  cd ..
fi

if [ -d "backend" ]; then
  echo "== Backend install/check =="
  cd backend
  if [ -f package-lock.json ]; then npm ci; else npm install; fi
  npm run typecheck
  npm run test
  npm run build
  npm run lint
  npm audit
  cd ..
fi

echo "All checks completed."
