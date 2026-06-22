#!/usr/bin/env bash
set -euo pipefail

if [ ! -f .env ]; then
  echo "Missing .env. Copy .env.example to .env and set AUTH_SECRET before starting staging." >&2
  exit 1
fi

auth_secret="$(grep -E '^AUTH_SECRET=' .env | tail -n 1 | cut -d '=' -f 2-)"
# Keep this placeholder list in sync with placeholderAuthSecrets in backend/src/config.ts.
case "$auth_secret" in
  ""|"replace-with-staging-only-random-string"|"dev-only-staging-auth-secret-change-before-production"|"change-me"|"change-me-in-production"|"changeme")
    echo "AUTH_SECRET must be replaced with a non-placeholder random string of at least 32 characters." >&2
    exit 1
    ;;
esac

if [ "${#auth_secret}" -lt 32 ]; then
  echo "AUTH_SECRET must be replaced with a non-placeholder random string of at least 32 characters." >&2
  exit 1
fi
