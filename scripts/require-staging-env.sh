#!/usr/bin/env bash
set -euo pipefail

. scripts/resolve-deploy-env.sh

auth_secret="$(grep -E '^AUTH_SECRET=' "$COGENTIA_RESOLVED_ENV_FILE" | tail -n 1 | cut -d '=' -f 2- || true)"
auth_secret="${auth_secret%\"}"
auth_secret="${auth_secret#\"}"
auth_secret="${auth_secret%\'}"
auth_secret="${auth_secret#\'}"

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
