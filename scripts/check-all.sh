#!/usr/bin/env bash
set -euo pipefail

ROOT="${1:-$(pwd)}"
cd "$ROOT"

if [ -d "frontend" ]; then
  echo "== Frontend install/check =="
  cd frontend
  # Dependency installation must not duplicate the explicit fail-closed audit below.
  # Keeping install offline-friendly avoids a transient advisory endpoint blocking every other check.
  if [ -f package-lock.json ]; then npm ci --no-audit; else npm install --no-audit; fi
  cd ..
  echo "== Architecture verification =="
  node --test scripts/verify-architecture.test.mjs
  node scripts/verify-architecture.mjs
  echo "== UI system contract verification =="
  node --test scripts/verify-ui-contract.test.mjs
  node scripts/verify-ui-contract.mjs
  echo "== Release identity gate verification =="
  node --test scripts/require-release-sha.test.mjs
  echo "== Bounded dependency audit verification =="
  node --test scripts/npm-audit.test.mjs
  cd frontend
  npm run typecheck
  npm run test
  npm run build
  npm run lint
  # Browser installation is an explicit one-time setup (`npm run e2e:install`).
  # Keeping downloads out of this gate prevents an unavailable CDN from hanging
  # otherwise-complete local verification; a missing browser still fails e2e.
  npm run e2e
  node ../scripts/npm-audit.mjs
  cd ..
fi

if [ -d "backend" ]; then
  echo "== Backend install/check =="
  cd backend
  if [ -f package-lock.json ]; then npm ci --no-audit; else npm install --no-audit; fi
  npm run typecheck
  npm run test
  npm run build
  npm run lint
  node ../scripts/npm-audit.mjs
  cd ..
fi

echo "All checks completed."
