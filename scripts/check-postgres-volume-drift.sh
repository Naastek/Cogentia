#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"

read_env_value() {
  local key="$1"
  awk -v key="$key" '
    /^[[:space:]]*#/ { next }
    {
      line = $0
      sub(/\r$/, "", line)
      pattern = "^[[:space:]]*(export[[:space:]]+)?" key "[[:space:]]*="
      if (line ~ pattern) {
        sub(pattern "[[:space:]]*", "", line)
        sub(/^[[:space:]]+/, "", line)
        sub(/[[:space:]]+$/, "", line)
        first = substr(line, 1, 1)
        last = substr(line, length(line), 1)
        quote = sprintf("%c", 39)
        if (length(line) >= 2 && ((first == "\"" && last == "\"") || (first == quote && last == quote))) {
          line = substr(line, 2, length(line) - 2)
        }
        value = line
      }
    }
    END { print value }
  ' "$COGENTIA_RESOLVED_ENV_FILE"
}

detect_docker_cmd() {
  if [ -n "${COGENTIA_DOCKER:-}" ]; then
    read -r -a docker_cmd <<<"$COGENTIA_DOCKER"
  elif docker info >/dev/null 2>&1; then
    docker_cmd=(docker)
  elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then
    docker_cmd=(sudo docker)
  else
    echo "Docker is unavailable; cannot verify the Cogentia postgres-data volume identity." >&2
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
compose_project_name="$(read_env_value COMPOSE_PROJECT_NAME)"
expected_volume="${compose_project_name}_postgres-data"
compose_config="$("$SCRIPT_DIR/compose.sh" --env-file "$COGENTIA_RESOLVED_ENV_FILE" -f "$ROOT/docker-compose.staging.yml" config)"
current_volume="$(printf '%s\n' "$compose_config" | parse_postgres_volume_name)"
if [ "$current_volume" != "$expected_volume" ]; then
  echo "Cogentia postgres-data volume identity mismatch: expected '$expected_volume', resolved '${current_volume:-<empty>}'." >&2
  exit 1
fi

# Inspect only Cogentia's exact volume. Never enumerate another project's SQL
# volumes: server-wide discovery couples unrelated deployments and leaks context.
volume_labels="$("${docker_cmd[@]}" volume inspect --format '{{ index .Labels "com.docker.compose.project" }}|{{ index .Labels "com.docker.compose.volume" }}' "$current_volume" 2>/dev/null || true)"
if [ -n "$volume_labels" ] && [ "$volume_labels" != "$compose_project_name|postgres-data" ]; then
  echo "Volume '$current_volume' is not owned by Cogentia Compose project '$compose_project_name'; refusing startup." >&2
  exit 1
fi

legacy_sqlite_volume="${compose_project_name}_sqlite-data"
legacy_sqlite_inspect="$("${docker_cmd[@]}" volume inspect "$legacy_sqlite_volume" 2>/dev/null || true)"
if [ -n "$legacy_sqlite_inspect" ]; then
  cutover_done="$(read_env_value COGENTIA_SQLITE_CUTOVER_DONE)"
  if [ "$cutover_done" != "true" ]; then
    echo "Cogentia legacy SQLite volume '$legacy_sqlite_volume' exists, but COGENTIA_SQLITE_CUTOVER_DONE=true is not set." >&2
    echo "Refusing normal startup: complete docs/postgres-cutover.md before enabling PostgreSQL." >&2
    exit 1
  fi
  echo "WARNING: Cogentia legacy SQLite volume '$legacy_sqlite_volume' is retained as a rollback point." >&2
fi
