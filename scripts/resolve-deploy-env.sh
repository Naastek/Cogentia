#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -n "${COGENTIA_DEPLOY_ENV:-}" ]; then
  deploy_env="$COGENTIA_DEPLOY_ENV"
elif [ -f "$ROOT/.env" ]; then
  deploy_env="$ROOT/.env"
else
  echo "Missing Cogentia deploy env. Create $ROOT/.env or set COGENTIA_DEPLOY_ENV explicitly." >&2
  exit 1
fi

case "$deploy_env" in
  /*) ;;
  *) deploy_env="$ROOT/$deploy_env" ;;
esac

if [ ! -f "$deploy_env" ]; then
  echo "Deploy env file does not exist: $deploy_env" >&2
  exit 1
fi

export COGENTIA_RESOLVED_ENV_FILE="$deploy_env"

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  printf '%s\n' "$COGENTIA_RESOLVED_ENV_FILE"
fi
