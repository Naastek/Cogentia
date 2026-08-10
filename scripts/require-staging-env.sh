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

read_effective_env_value() {
  local key="$1"
  strip_env_value "$(read_env_file_value "$key")"
}

resolve_compose_postgres_identity() {
  local compose_user compose_database requested_user requested_database
  compose_user="$(read_effective_env_value POSTGRES_USER)"
  compose_database="$(read_effective_env_value POSTGRES_DB)"
  requested_user="$(read_effective_env_value PGUSER)"
  requested_database="$(read_effective_env_value PGDATABASE)"
  compose_user="${compose_user:-cogentia}"
  compose_database="${compose_database:-cogentia}"
  if [ -n "$requested_user" ] && [ "$requested_user" != "$compose_user" ]; then
    echo "PGUSER ('$requested_user') does not match Compose POSTGRES_USER ('$compose_user'); container backup/restore must use the PostgreSQL service identity." >&2
    exit 1
  fi
  if [ -n "$requested_database" ] && [ "$requested_database" != "$compose_database" ]; then
    echo "PGDATABASE ('$requested_database') does not match Compose POSTGRES_DB ('$compose_database'); container backup/restore must use the PostgreSQL service database." >&2
    exit 1
  fi
  COGENTIA_COMPOSE_POSTGRES_USER="$compose_user"
  COGENTIA_COMPOSE_POSTGRES_DB="$compose_database"
  export COGENTIA_COMPOSE_POSTGRES_USER COGENTIA_COMPOSE_POSTGRES_DB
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

# Keep this predicate in sync with isPlaceholderDatabasePassword in backend/src/config.ts.
is_placeholder_database_password() {
  case "$1" in
    "change-me"|"changeme"|*"replace-with-strong-postgres-password"*) return 0 ;;
    *) return 1 ;;
  esac
}

deployment_id="$(read_effective_env_value COGENTIA_DEPLOYMENT_ID)"
compose_project_name="$(read_effective_env_value COMPOSE_PROJECT_NAME)"
auth_secret="$(read_effective_env_value AUTH_SECRET)"
database_url="$(read_effective_env_value DATABASE_URL)"
postgres_password="$(read_effective_env_value POSTGRES_PASSWORD)"
pg_host="$(read_effective_env_value PGHOST)"
pg_user="$(read_effective_env_value PGUSER)"
pg_password="$(read_effective_env_value PGPASSWORD)"
pg_database="$(read_effective_env_value PGDATABASE)"
integration_writes="$(read_effective_env_value ENABLE_INTEGRATION_WRITES)"
integration_credentials_key="$(read_effective_env_value INTEGRATION_CREDENTIALS_KEY)"

if [ "$deployment_id" != "cogentia" ]; then
  echo "COGENTIA_DEPLOYMENT_ID=cogentia is required in the selected deployment env; refusing a file that may belong to another project." >&2
  exit 1
fi

case "$compose_project_name" in
  cogentia-local|cogentia-staging) ;;
  *)
    echo "COMPOSE_PROJECT_NAME must be the dedicated 'cogentia-local' or 'cogentia-staging' identity; got '${compose_project_name:-<empty>}'." >&2
    exit 1
    ;;
esac

if [ -n "$database_url" ]; then
  echo "DATABASE_URL is forbidden in the Compose deployment env. Use the isolated POSTGRES_USER/POSTGRES_DB/POSTGRES_PASSWORD service identity instead." >&2
  exit 1
fi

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

if [ "$(printf '%s' "$integration_writes" | tr '[:upper:]' '[:lower:]')" = "true" ]; then
  if [ -z "$integration_credentials_key" ]; then
    echo "INTEGRATION_CREDENTIALS_KEY is required when ENABLE_INTEGRATION_WRITES=true." >&2
    exit 1
  fi
  if ! INTEGRATION_KEY_TO_CHECK="$integration_credentials_key" node -e '
    const value = process.env.INTEGRATION_KEY_TO_CHECK || "";
    const isHex = /^[a-f0-9]{64}$/i.test(value);
    const isBase64Url = /^[A-Za-z0-9_-]{43}$/.test(value);
    const decoded = isHex
      ? Buffer.from(value, "hex")
      : isBase64Url
        ? Buffer.from(value, "base64url")
        : Buffer.alloc(0);
    process.exit(decoded.length === 32 && new Set(decoded).size >= 4 ? 0 : 1);
  '; then
    echo "INTEGRATION_CREDENTIALS_KEY must be a non-repeating random 32-byte hex or base64url value." >&2
    exit 1
  fi
fi

# Accept either explicit libpq PG* variables or
# the POSTGRES_* values that Compose maps to PG* inside the backend container.
effective_pg_host="${pg_host:-postgres}"
effective_pg_user="${pg_user:-$(read_effective_env_value POSTGRES_USER)}"
effective_pg_password="${pg_password:-$postgres_password}"
effective_pg_database="${pg_database:-$(read_effective_env_value POSTGRES_DB)}"
if [ -z "$effective_pg_host" ] || [ -z "$effective_pg_user" ] || [ -z "$effective_pg_password" ] || [ -z "$effective_pg_database" ]; then
  echo "Complete PGHOST/PGUSER/PGPASSWORD/PGDATABASE or the POSTGRES_* Compose service values." >&2
  exit 1
fi

if is_placeholder_database_password "$effective_pg_password"; then
  echo "PGPASSWORD/POSTGRES_PASSWORD must be set to a non-placeholder value." >&2
  exit 1
fi

if [ -z "$postgres_password" ] || is_placeholder_database_password "$postgres_password"; then
  echo "POSTGRES_PASSWORD must be set to a non-placeholder value." >&2
  exit 1
fi

fail_if_non_production_node_env "$COGENTIA_RESOLVED_ENV_FILE" "$(read_env_file_value NODE_ENV)"

fail_if_legacy_repair_enabled "$COGENTIA_RESOLVED_ENV_FILE" "$(read_env_file_value ENABLE_LEGACY_DATA_REPAIR)"

"$SCRIPT_DIR/check-postgres-volume-drift.sh"
