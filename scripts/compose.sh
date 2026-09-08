#!/usr/bin/env bash
set -euo pipefail

env_file=""
expect_env_file=false
for arg in "$@"; do
  if [ "$expect_env_file" = true ]; then
    env_file="$arg"
    expect_env_file=false
    continue
  fi
  case "$arg" in
    --env-file) expect_env_file=true ;;
    --env-file=*) env_file="${arg#--env-file=}" ;;
    -p|--project-name|--project-name=*)
      echo "Do not override the Compose project name; it is read from the verified Cogentia deployment env." >&2
      exit 2
      ;;
  esac
done

if [ -z "$env_file" ] || [ ! -f "$env_file" ]; then
  echo "scripts/compose.sh requires an existing --env-file so it cannot inherit another project's configuration." >&2
  exit 2
fi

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
  ' "$env_file"
}

deployment_id="$(read_env_value COGENTIA_DEPLOYMENT_ID)"
project_name="$(read_env_value COMPOSE_PROJECT_NAME)"
if [ "$deployment_id" != "cogentia" ]; then
  echo "Refusing Compose command: selected env is not marked COGENTIA_DEPLOYMENT_ID=cogentia." >&2
  exit 1
fi
case "$project_name" in
  cogentia-local|cogentia-staging) ;;
  *)
    echo "Refusing Compose command outside the dedicated 'cogentia-local' or 'cogentia-staging' project identity." >&2
    exit 1
    ;;
esac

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

# Compose performs variable interpolation in the client process. On hosts where
# Docker requires sudo, the default sudo environment policy would otherwise
# discard the immutable release identity and silently apply the `local` label.
case "${docker_cmd[0]}" in
  sudo|*/sudo)
    if [ -n "${COGENTIA_RELEASE_SHA:-}" ]; then
      docker_cmd=("${docker_cmd[0]}" --preserve-env=COGENTIA_RELEASE_SHA,COGENTIA_BACKEND_SHA,COGENTIA_FRONTEND_SHA "${docker_cmd[@]:1}")
    fi
    ;;
esac

exec env \
  -u COMPOSE_PROJECT_NAME \
  -u POSTGRES_USER -u POSTGRES_DB -u POSTGRES_PASSWORD -u POSTGRES_BIND -u POSTGRES_PORT \
  -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD -u PGDATABASE -u DATABASE_URL \
  -u AUTH_SECRET -u AUTH_TOKEN_TTL_SECONDS \
  -u NODE_ENV -u PORT -u CORS_ORIGIN \
  -u AI_API_KEY -u AI_API_BASE_URL -u AI_MODEL -u AI_TIMEOUT_MS \
  -u STAGING_HTTP_BIND -u STAGING_HTTP_PORT \
  -u ENABLE_FUTURE_WRITE_APIS -u ENABLE_INTEGRATION_WRITES -u INTEGRATION_CREDENTIALS_KEY \
  -u VITE_API_MODE -u VITE_API_BASE_URL -u VITE_APP_BASE_PATH -u VITE_ASSET_BASE \
  "${docker_cmd[@]}" compose --project-name "$project_name" "$@"
