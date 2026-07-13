#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"

env_file_override="$(awk -F= '
  /^[[:space:]]*#/ { next }
  /^[[:space:]]*(export[[:space:]]+)?ALLOW_POSTGRES_VOLUME_DRIFT[[:space:]]*=/ {
    sub(/^[^=]*=[[:space:]]*/, ""); gsub(/^"|"$/, ""); gsub(/^\047|\047$/, ""); value=$0
  }
  END { print value }
' "$COGENTIA_RESOLVED_ENV_FILE")"
allow_drift="${ALLOW_POSTGRES_VOLUME_DRIFT:-$env_file_override}"
cutover_done_file_override="$(awk -F= '
  /^[[:space:]]*#/ { next }
  /^[[:space:]]*(export[[:space:]]+)?COGENTIA_SQLITE_CUTOVER_DONE[[:space:]]*=/ {
    sub(/^[^=]*=[[:space:]]*/, ""); gsub(/^"|"$/, ""); gsub(/^\047|\047$/, ""); value=$0
  }
  END { print value }
' "$COGENTIA_RESOLVED_ENV_FILE")"
cutover_done="${COGENTIA_SQLITE_CUTOVER_DONE:-$cutover_done_file_override}"

detect_docker_cmd() {
  if [ -n "${COGENTIA_DOCKER:-}" ]; then
    read -r -a docker_cmd <<<"$COGENTIA_DOCKER"
  elif docker info >/dev/null 2>&1; then
    docker_cmd=(docker)
  elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then
    docker_cmd=(sudo docker)
  else
    echo "Docker is unavailable; cannot verify postgres-data volume identity." >&2
    exit 1
  fi
  "${docker_cmd[@]}" info >/dev/null 2>&1
}

parse_postgres_volume_name() {
  awk '
    /^volumes:/ { in_volumes = 1; next }
    in_volumes && /^[^[:space:]]/ { in_volumes = 0 }
    in_volumes && /^  postgres-data:/ { in_postgres = 1; next }
    in_postgres && /^  [^[:space:]][^:]*:/ { in_postgres = 0 }
    in_postgres && /^[[:space:]]+name:[[:space:]]*/ {
      sub(/^[[:space:]]+name:[[:space:]]*/, ""); gsub(/^"|"$/, ""); print; exit
    }
  '
}

docker_cmd=()
detect_docker_cmd
compose_config="$("${docker_cmd[@]}" compose --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f "$ROOT/docker-compose.staging.yml" config)"
current_volume="$(printf '%s\n' "$compose_config" | parse_postgres_volume_name)"
if [ -z "$current_volume" ]; then
  echo "Could not determine the resolved postgres-data Docker volume name." >&2
  exit 1
fi

all_volumes="$("${docker_cmd[@]}" volume ls --format '{{.Name}}' 2>/dev/null || true)"
legacy_sqlite_volumes="$(
  {
    "${docker_cmd[@]}" volume ls --filter label=com.docker.compose.volume=sqlite-data --format '{{.Name}}' 2>/dev/null || true
    printf '%s\n' "$all_volumes" | awk '/_sqlite-data$/ { print }'
  } | awk 'NF && !seen[$0]++ { print }'
)"
if [ -n "$legacy_sqlite_volumes" ]; then
  if [ "$cutover_done" != "true" ]; then
    echo "Legacy SQLite data volumes were found, but COGENTIA_SQLITE_CUTOVER_DONE=true is not set:" >&2
    printf '%s\n' "$legacy_sqlite_volumes" >&2
    echo "Refusing normal startup: an empty PostgreSQL volume could otherwise start with seed-only data while business data remains in SQLite." >&2
    echo "Follow docs/postgres-cutover.md completely, including dry-run, confirmed migration, row-count verification, and backend validation; only then set COGENTIA_SQLITE_CUTOVER_DONE=true." >&2
    exit 1
  fi
  echo "WARNING: COGENTIA_SQLITE_CUTOVER_DONE=true; legacy SQLite volumes are retained as rollback points:" >&2
  printf '%s\n' "$legacy_sqlite_volumes" >&2
  echo "Delete them only after the verification and retention window." >&2
fi

known_volumes="$(
  {
    "${docker_cmd[@]}" volume ls --filter label=com.docker.compose.volume=postgres-data --format '{{.Name}}' 2>/dev/null || true
    printf '%s\n' "$all_volumes" | awk '/postgres-data/ { print }'
  } | awk 'NF && !seen[$0]++ { print }'
)"
other_volumes="$(printf '%s\n' "$known_volumes" | awk -v current="$current_volume" 'NF && $0 != current { print }')"
if [ -n "$other_volumes" ]; then
  if [ "$allow_drift" = "true" ]; then
    echo "WARNING: ALLOW_POSTGRES_VOLUME_DRIFT=true; continuing with '$current_volume' despite other postgres-data volumes:" >&2
    printf '%s\n' "$other_volumes" >&2
    exit 0
  fi
  echo "COMPOSE_PROJECT_NAME drift detected: resolved postgres-data volume is '$current_volume', but other postgres-data volumes exist:" >&2
  printf '%s\n' "$other_volumes" >&2
  echo "Refusing to continue because the current project may attach an empty PostgreSQL volume." >&2
  echo "Restore the intended COMPOSE_PROJECT_NAME, or set ALLOW_POSTGRES_VOLUME_DRIFT=true only after explicitly verifying the target volume." >&2
  exit 1
fi
