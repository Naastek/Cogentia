#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "${1:-}" = --help ]; then
  echo "Usage: $0 <full-40-character-commit-sha> [--scope auto|frontend|backend|all] [--plan-only] [--recover | --bootstrap]"
  exit 0
fi
if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <full-40-character-commit-sha> [--scope auto|frontend|backend|all] [--plan-only] [--recover | --bootstrap]" >&2
  exit 64
fi

# This gate intentionally precedes environment parsing and every Compose/network action.
release_sha="$1"
shift
"$ROOT/scripts/require-release-sha.sh" "$release_sha"

deploy_env="${COGENTIA_DEPLOY_ENV:-}"
if [ -z "$deploy_env" ] && [ -f "$ROOT/.env" ]; then
  deploy_env="$ROOT/.env"
fi
if [ -z "$deploy_env" ]; then
  echo "Missing Cogentia deploy env. Set COGENTIA_DEPLOY_ENV or create $ROOT/.env." >&2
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

forward=("$@")

# Build and start only from an immutable archive of the approved commit. The
# checkout may move after the first gate, but it can no longer change the bytes
# supplied to Docker.
archive_root="$(mktemp -d "/tmp/cogentia-release-${release_sha:0:12}.XXXXXX")"
cleanup() {
  case "$archive_root" in
    /tmp/cogentia-release-*) rm -rf -- "$archive_root" ;;
    *) echo "Refusing to clean unexpected release archive path: $archive_root" >&2 ;;
  esac
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$ROOT" archive --format=tar "$release_sha" | tar -xf - -C "$archive_root"
printf '%s\n' "$release_sha" > "$archive_root/.cogentia-release-sha"

export COGENTIA_DEPLOY_ENV="$deploy_env"
export COGENTIA_RELEASE_SHA="$release_sha"
export COGENTIA_RELEASE_REPOSITORY="$ROOT"
if [ "${#forward[@]}" -eq 0 ]; then
  node "$archive_root/scripts/release-deploy.mjs"
else
  node "$archive_root/scripts/release-deploy.mjs" "${forward[@]}"
fi
