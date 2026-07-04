#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

. "$SCRIPT_DIR/resolve-deploy-env.sh"

strip_env_value() {
  local value="$1"
  value="$(printf '%s' "$value" | sed -e 's/\r$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  value="${value%\"}"
  value="${value#\"}"
  value="${value%\'}"
  value="${value#\'}"
  printf '%s' "$value"
}

read_env_file_value() {
  local key="$1"
  awk -v key="$key" '
    /^[[:space:]]*#/ { next }
    {
      line = $0
      sub(/\r$/, "", line)
      pattern = "^[[:space:]]*(export[[:space:]]+)?" key "[[:space:]]*="
      if (line ~ pattern) {
        sub(pattern "[[:space:]]*", "", line)
        print line
      }
    }
  ' "$COGENTIA_RESOLVED_ENV_FILE" | tail -n 1
}

read_shell_env_value() {
  local key="$1"
  printenv "$key" 2>/dev/null || true
}

read_effective_env_value() {
  local key="$1"
  local shell_value
  shell_value="$(strip_env_value "$(read_shell_env_value "$key")")"
  if [ -n "$shell_value" ]; then
    printf '%s' "$shell_value"
    return
  fi
  strip_env_value "$(read_env_file_value "$key")"
}

fail_if_non_production_node_env() {
  local source="$1"
  local value="$2"
  value="$(strip_env_value "$value")"
  if [ -n "$value" ] && [ "$value" != "production" ]; then
    echo "NODE_ENV from $source must be production for this deployment preflight; got '$value'." >&2
    exit 1
  fi
}

fail_if_legacy_repair_enabled() {
  local source="$1"
  local value="$2"
  value="$(strip_env_value "$value")"
  case "$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')" in
    true)
      echo "ENABLE_LEGACY_DATA_REPAIR=true from $source is forbidden for staging/production deploys." >&2
      exit 1
      ;;
  esac
}

auth_secret="$(read_effective_env_value AUTH_SECRET)"

# Keep this placeholder list in sync with placeholderAuthSecrets in backend/src/config.ts.
case "$auth_secret" in
  ""|"replace-with-staging-only-random-string"|"dev-only-staging-auth-secret-change-before-production"|"change-me"|"change-me-in-production"|"changeme"|"TODO-set-strong-random-secret-before-use")
    echo "AUTH_SECRET must be replaced with a non-placeholder random string of at least 32 characters." >&2
    exit 1
    ;;
esac

if [ "${#auth_secret}" -lt 32 ]; then
  echo "AUTH_SECRET must be replaced with a non-placeholder random string of at least 32 characters." >&2
  exit 1
fi

fail_if_non_production_node_env "environment" "$(read_shell_env_value NODE_ENV)"
fail_if_non_production_node_env "$COGENTIA_RESOLVED_ENV_FILE" "$(read_env_file_value NODE_ENV)"

fail_if_legacy_repair_enabled "environment" "$(read_shell_env_value ENABLE_LEGACY_DATA_REPAIR)"
fail_if_legacy_repair_enabled "$COGENTIA_RESOLVED_ENV_FILE" "$(read_env_file_value ENABLE_LEGACY_DATA_REPAIR)"

"$SCRIPT_DIR/check-sqlite-volume-drift.sh"
