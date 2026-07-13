#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

valid_secret="12345678901234567890123456789012"
last_stdout="$tmp/stdout"
last_stderr="$tmp/stderr"

write_env() {
  local file="$1"
  shift
  {
    printf 'AUTH_SECRET=%s\n' "$valid_secret"
    printf 'DATABASE_URL=%s\n' 'postgresql://cogentia:valid-password@postgres:5432/cogentia'
    printf 'POSTGRES_PASSWORD=%s\n' 'valid-password'
    printf '%s\n' "$@"
  } >"$file"
}

expect_success() {
  local label="$1"
  shift
  if ! "$@" >"$last_stdout" 2>"$last_stderr"; then
    echo "FAIL: expected success for $label" >&2
    cat "$last_stdout" >&2 || true
    cat "$last_stderr" >&2 || true
    exit 1
  fi
}

expect_failure() {
  local label="$1"
  shift
  if "$@" >"$last_stdout" 2>"$last_stderr"; then
    echo "FAIL: expected failure for $label" >&2
    cat "$last_stdout" >&2 || true
    cat "$last_stderr" >&2 || true
    exit 1
  fi
}

base_env="$tmp/base.env"
write_env "$base_env"
expect_success "valid PostgreSQL staging environment" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" bash scripts/require-staging-env.sh

discrete_env="$tmp/discrete.env"
write_env "$discrete_env" "DATABASE_URL=" "PGHOST=postgres" "PGUSER=cogentia" "PGPASSWORD=valid/pass#word?100%" "PGDATABASE=cogentia"
expect_success "valid discrete PostgreSQL staging environment" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u PGHOST -u PGUSER -u PGPASSWORD -u PGDATABASE COGENTIA_DEPLOY_ENV="$discrete_env" bash scripts/require-staging-env.sh

node_env_file="$tmp/node-env-development.env"
write_env "$node_env_file" "NODE_ENV=development"
expect_failure "NODE_ENV from env file is not production" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$node_env_file" bash scripts/require-staging-env.sh
grep -q "NODE_ENV" "$last_stderr"

expect_failure "NODE_ENV from shell is not production" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" NODE_ENV=development bash scripts/require-staging-env.sh
grep -q "NODE_ENV" "$last_stderr"

legacy_file="$tmp/legacy-repair.env"
write_env "$legacy_file" "ENABLE_LEGACY_DATA_REPAIR=true"
expect_failure "legacy repair switch from env file" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$legacy_file" bash scripts/require-staging-env.sh
grep -q "ENABLE_LEGACY_DATA_REPAIR=true" "$last_stderr"

expect_failure "legacy repair switch from shell" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" ENABLE_LEGACY_DATA_REPAIR=true bash scripts/require-staging-env.sh
grep -q "ENABLE_LEGACY_DATA_REPAIR=true" "$last_stderr"

invalid_database_url="$tmp/invalid-database-url.env"
write_env "$invalid_database_url" "DATABASE_URL=postgresql://user:password@localhost:5432/database"
expect_failure "placeholder DATABASE_URL" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD COGENTIA_DEPLOY_ENV="$invalid_database_url" bash scripts/require-staging-env.sh
grep -q "DATABASE_URL" "$last_stderr"

invalid_postgres_password="$tmp/invalid-postgres-password.env"
write_env "$invalid_postgres_password" "POSTGRES_PASSWORD=change-me"
expect_failure "placeholder POSTGRES_PASSWORD" env -u AUTH_SECRET -u DATABASE_URL -u POSTGRES_PASSWORD COGENTIA_DEPLOY_ENV="$invalid_postgres_password" bash scripts/require-staging-env.sh
grep -q "POSTGRES_PASSWORD" "$last_stderr"

echo "deploy safeguard self-test passed"
