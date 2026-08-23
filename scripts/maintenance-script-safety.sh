#!/usr/bin/env bash

prepare_maintenance_execution() {
  local confirmation_variable="$1"
  local expected_confirmation="$2"
  shift 2

  MAINTENANCE_APPLY=false
  MAINTENANCE_NODE_ARGS=()
  MAINTENANCE_DIRECT_NODE_ARGS=()
  MAINTENANCE_EXEC_ENV=()
  MAINTENANCE_CONTAINER_BACKUP=""

  if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--apply" ]; }; then
    echo "Usage: $0 [--apply]" >&2
    exit 2
  fi
  if [ "$#" -eq 0 ]; then
    return
  fi

  MAINTENANCE_APPLY=true
  local confirmation_value
  eval "confirmation_value=\${${confirmation_variable}:-}"
  if [ "$confirmation_value" != "$expected_confirmation" ]; then
    echo "Set ${confirmation_variable}=${expected_confirmation} to apply this maintenance operation." >&2
    exit 2
  fi
  if [ -z "${VERIFIED_POSTGRES_BACKUP:-}" ] || [ "${VERIFIED_POSTGRES_BACKUP#/}" = "$VERIFIED_POSTGRES_BACKUP" ]; then
    echo "Set VERIFIED_POSTGRES_BACKUP to an absolute path for the reviewed pg_dump -Fc archive." >&2
    exit 2
  fi
  if [ ! -f "$VERIFIED_POSTGRES_BACKUP" ]; then
    echo "VERIFIED_POSTGRES_BACKUP does not exist: $VERIFIED_POSTGRES_BACKUP" >&2
    exit 2
  fi

  "$SCRIPT_DIR/compose.sh" \
    --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
    -f "$ROOT/docker-compose.staging.yml" \
    exec -T postgres pg_restore --list <"$VERIFIED_POSTGRES_BACKUP" >/dev/null

  MAINTENANCE_CONTAINER_BACKUP="/tmp/cogentia-maintenance-backup-$$.dump"
  "$SCRIPT_DIR/compose.sh" \
    --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
    -f "$ROOT/docker-compose.staging.yml" \
    cp "$VERIFIED_POSTGRES_BACKUP" "backend:$MAINTENANCE_CONTAINER_BACKUP"

  MAINTENANCE_NODE_ARGS=(-- --apply)
  MAINTENANCE_DIRECT_NODE_ARGS=(--apply)
  MAINTENANCE_EXEC_ENV=(
    -e "${confirmation_variable}=${expected_confirmation}"
    -e "VERIFIED_POSTGRES_BACKUP=$MAINTENANCE_CONTAINER_BACKUP"
  )
}

cleanup_maintenance_execution() {
  if [ -z "${MAINTENANCE_CONTAINER_BACKUP:-}" ]; then
    return
  fi
  "$SCRIPT_DIR/compose.sh" \
    --env-file "$COGENTIA_RESOLVED_ENV_FILE" \
    -f "$ROOT/docker-compose.staging.yml" \
    exec -T backend rm -f "$MAINTENANCE_CONTAINER_BACKUP" >/dev/null 2>&1 || true
}
