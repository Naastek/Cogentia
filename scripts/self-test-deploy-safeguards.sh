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

fake_unavailable_docker="$tmp/docker-unavailable"
cat >"$fake_unavailable_docker" <<'SH'
#!/usr/bin/env bash
exit 1
SH
chmod +x "$fake_unavailable_docker"

base_env="$tmp/base.env"
write_env "$base_env"
expect_success "NODE_ENV unset with Docker unavailable" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_unavailable_docker" bash scripts/require-staging-env.sh

node_env_file="$tmp/node-env-development.env"
write_env "$node_env_file" "NODE_ENV=development"
expect_failure "NODE_ENV from env file is not production" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$node_env_file" COGENTIA_DOCKER="$fake_unavailable_docker" bash scripts/require-staging-env.sh
grep -q "NODE_ENV" "$last_stderr"

expect_failure "NODE_ENV from shell is not production" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_unavailable_docker" NODE_ENV=development bash scripts/require-staging-env.sh
grep -q "NODE_ENV" "$last_stderr"

legacy_file="$tmp/legacy-repair.env"
write_env "$legacy_file" "ENABLE_LEGACY_DATA_REPAIR=true"
expect_failure "legacy repair switch from env file" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$legacy_file" COGENTIA_DOCKER="$fake_unavailable_docker" bash scripts/require-staging-env.sh
grep -q "ENABLE_LEGACY_DATA_REPAIR=true" "$last_stderr"

expect_failure "legacy repair switch from shell" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_unavailable_docker" ENABLE_LEGACY_DATA_REPAIR=true bash scripts/require-staging-env.sh
grep -q "ENABLE_LEGACY_DATA_REPAIR=true" "$last_stderr"

fake_docker="$tmp/docker"
cat >"$fake_docker" <<'SH'
#!/usr/bin/env bash
set -eu

case "$1" in
  info)
    exit 0
    ;;
  compose)
    cat <<'YAML'
name: cogentia-staging
volumes:
  sqlite-data:
    name: cogentia-staging_sqlite-data
YAML
    exit 0
    ;;
  volume)
    case "$2" in
      inspect)
        if [ "${FAKE_CURRENT_VOLUME_EXISTS:-0}" = "1" ] && [ "${3:-}" = "cogentia-staging_sqlite-data" ]; then
          exit 0
        fi
        exit 1
        ;;
      ls)
        if [ "${FAKE_NO_OTHER_VOLUMES:-0}" = "1" ]; then
          if [ "${FAKE_CURRENT_VOLUME_EXISTS:-0}" = "1" ]; then
            printf '%s\n' "cogentia-staging_sqlite-data"
          fi
        else
          printf '%s\n' "cogentia-old_sqlite-data"
          if [ "${FAKE_CURRENT_VOLUME_EXISTS:-0}" = "1" ]; then
            printf '%s\n' "cogentia-staging_sqlite-data"
          fi
        fi
        exit 0
        ;;
    esac
    ;;
esac

echo "unexpected fake docker invocation: $*" >&2
exit 1
SH
chmod +x "$fake_docker"

expect_failure "sqlite-data volume drift" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_docker" bash scripts/require-staging-env.sh
grep -q "COMPOSE_PROJECT_NAME drift warning" "$last_stderr"

fake_backup="$tmp/fake-backup.sqlite"
: >"$fake_backup"
expect_failure "docker restore sqlite-data volume drift" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_docker" bash scripts/restore-sqlite.sh --docker "$fake_backup"
grep -q "COMPOSE_PROJECT_NAME drift warning" "$last_stderr"

expect_failure "current sqlite-data volume exists but old sqlite-data volume also exists" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_docker" FAKE_CURRENT_VOLUME_EXISTS=1 bash scripts/require-staging-env.sh
grep -q "COMPOSE_PROJECT_NAME drift warning" "$last_stderr"

expect_success "only current sqlite-data volume exists" env -u AUTH_SECRET -u NODE_ENV -u ENABLE_LEGACY_DATA_REPAIR COGENTIA_DEPLOY_ENV="$base_env" COGENTIA_DOCKER="$fake_docker" FAKE_CURRENT_VOLUME_EXISTS=1 FAKE_NO_OTHER_VOLUMES=1 bash scripts/require-staging-env.sh
grep -q "Resolved sqlite-data Docker volume: cogentia-staging_sqlite-data" "$last_stdout"

echo "deploy safeguard self-test passed"
