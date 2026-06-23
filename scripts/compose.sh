#!/usr/bin/env bash
set -euo pipefail

if [ -n "${COGENTIA_DOCKER:-}" ]; then
  read -r -a docker_cmd <<<"$COGENTIA_DOCKER"
elif docker info >/dev/null 2>&1; then
  docker_cmd=(docker)
elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then
  docker_cmd=(sudo docker)
else
  echo "Docker is unavailable, or the current user cannot access the Docker daemon." >&2
  echo "Grant Docker access, run with sudo, or set COGENTIA_DOCKER='sudo docker'." >&2
  exit 1
fi

exec "${docker_cmd[@]}" compose "$@"
