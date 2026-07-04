#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"

detect_docker_cmd() {
  if [ -n "${COGENTIA_DOCKER:-}" ]; then
    read -r -a docker_cmd <<<"$COGENTIA_DOCKER"
    if "${docker_cmd[@]}" info >/dev/null 2>&1; then
      return 0
    fi
    return 1
  fi

  if docker info >/dev/null 2>&1; then
    docker_cmd=(docker)
    return 0
  fi

  if command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then
    docker_cmd=(sudo docker)
    return 0
  fi

  return 1
}

parse_sqlite_volume_name() {
  awk '
    /^volumes:/ { in_volumes = 1; next }
    in_volumes && /^[^[:space:]]/ { in_volumes = 0 }
    in_volumes && /^  sqlite-data:/ { in_sqlite = 1; next }
    in_sqlite && /^  [^[:space:]][^:]*:/ { in_sqlite = 0 }
    in_sqlite && /^[[:space:]]+name:[[:space:]]*/ {
      sub(/^[[:space:]]+name:[[:space:]]*/, "")
      gsub(/^"|"$/, "")
      print
      exit
    }
  '
}

docker_cmd=()
if ! detect_docker_cmd; then
  echo "Docker is unavailable; skipping sqlite-data volume drift check." >&2
  exit 0
fi

compose_config="$("${docker_cmd[@]}" compose --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f "$ROOT/docker-compose.staging.yml" config)"
current_volume="$(printf '%s\n' "$compose_config" | parse_sqlite_volume_name)"
if [ -z "$current_volume" ]; then
  echo "Could not determine the resolved sqlite-data Docker volume name from docker compose config." >&2
  exit 1
fi

echo "Resolved sqlite-data Docker volume: $current_volume"

label_sqlite_volumes="$("${docker_cmd[@]}" volume ls --filter label=com.docker.compose.volume=sqlite-data --format '{{.Name}}' 2>/dev/null || true)"
name_sqlite_volumes="$("${docker_cmd[@]}" volume ls --format '{{.Name}}' | awk '/sqlite-data/ { print }')"
other_sqlite_volumes="$(
  {
    printf '%s\n' "$label_sqlite_volumes"
    printf '%s\n' "$name_sqlite_volumes"
  } | awk -v current="$current_volume" 'NF && $0 != current && !seen[$0]++ { print }'
)"

if [ -n "$other_sqlite_volumes" ]; then
  echo "COMPOSE_PROJECT_NAME drift warning: resolved sqlite-data volume is '$current_volume', but other sqlite-data volumes were found:" >&2
  printf '%s\n' "$other_sqlite_volumes" >&2
  echo "Refusing to continue because this may attach the deployment to an empty database volume." >&2
  exit 1
fi
