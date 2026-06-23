#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

SHARED_SERVER_INFO_DIR="${COGENTIA_SERVER_INFO_DIR:-/Users/junyu/DevProjects/SC Server Info/tencent cloud 1/cogentia}"
DEFAULT_SHARED_ENV="$SHARED_SERVER_INFO_DIR/cogentia-deploy.env"

if [ -n "${COGENTIA_DEPLOY_ENV:-}" ]; then
  deploy_env="$COGENTIA_DEPLOY_ENV"
elif [ -f "$ROOT/.env" ]; then
  deploy_env="$ROOT/.env"
elif [ -f "$DEFAULT_SHARED_ENV" ]; then
  deploy_env="$DEFAULT_SHARED_ENV"
else
  echo "Missing deploy env. Create .env, set COGENTIA_DEPLOY_ENV, or add $DEFAULT_SHARED_ENV." >&2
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
