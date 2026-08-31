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

inspect_cogentia_volume() {
  local volume="$1"
  local expected_compose_volume="$2"
  local labels
  if labels="$("${docker_cmd[@]}" volume inspect --format '{{ index .Labels "com.docker.compose.project" }}|{{ index .Labels "com.docker.compose.volume" }}' "$volume" 2>&1)"; then
    if [ "$labels" != "$compose_project_name|$expected_compose_volume" ]; then
      echo "Volume '$volume' is not owned by Cogentia Compose project '$compose_project_name' as '$expected_compose_volume'; refusing startup." >&2
      exit 1
    fi
    return 0
  fi

  # A missing volume is normal before Compose creates it. Do not turn an API,
  # permission, daemon, or formatting failure into a false 'missing' result.
  if [ "$labels" = "[]" ] || printf '%s\n' "$labels" | grep -Fqi 'no such volume'; then
    return 3
  fi

  echo "Unable to inspect Cogentia volume '$volume'; refusing startup: ${labels:-Docker returned no diagnostic}." >&2
  exit 1
}

# Inspect only Cogentia's exact volumes. Never enumerate another project's SQL
# volumes: server-wide discovery couples unrelated deployments and leaks context.
inspect_cogentia_volume "$current_volume" postgres-data || current_volume_missing=$?
if [ "${current_volume_missing:-0}" -eq 3 ]; then
  echo "Cogentia postgres-data volume '$current_volume' does not exist yet; Compose may create it." >&2
fi

legacy_sqlite_volume="${compose_project_name}_sqlite-data"
if inspect_cogentia_volume "$legacy_sqlite_volume" sqlite-data; then
  cutover_done="$(read_env_value COGENTIA_SQLITE_CUTOVER_DONE)"
  if [ "$cutover_done" != "true" ]; then
    echo "Cogentia legacy SQLite volume '$legacy_sqlite_volume' exists, but COGENTIA_SQLITE_CUTOVER_DONE=true is not set." >&2
    echo "Refusing normal startup: complete docs/postgres-cutover.md before enabling PostgreSQL." >&2
    exit 1
  fi
  echo "WARNING: Cogentia legacy SQLite volume '$legacy_sqlite_volume' is retained as a rollback point." >&2
else
  legacy_sqlite_volume_missing=$?
  if [ "$legacy_sqlite_volume_missing" -ne 3 ]; then
    exit "$legacy_sqlite_volume_missing"
  fi
fi
