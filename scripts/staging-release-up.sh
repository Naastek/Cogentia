#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "${1:-}" = --help ]; then
  echo "Usage: $0 <full-40-character-commit-sha> [--scope auto|frontend|backend|all] [--plan-only] [--recover | --bootstrap] [--attestation <path>]"
  echo "Requires RELEASE_ATTESTATION_FILE or --attestation, signed with the deployment env RELEASE_ATTESTATION_KEY."
  echo "Only first-time --bootstrap may omit it with CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION=YES. Invalid supplied proofs always fail."
  exit 0
fi
if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <full-40-character-commit-sha> [--scope auto|frontend|backend|all] [--plan-only] [--recover | --bootstrap] [--attestation <path>]" >&2
  exit 64
fi

# This gate intentionally precedes environment parsing and every Compose/network action.
release_sha="$1"
shift
"$ROOT/scripts/require-release-sha.sh" "$release_sha"

deploy_env="${COGENTIA_DEPLOY_ENV:-}"
if [ -z "$deploy_env" ] && [ -f "$ROOT/.env" ]; then
  deploy_env="$ROOT/.env"
fi
if [ -z "$deploy_env" ]; then
  echo "Missing Cogentia deploy env. Set COGENTIA_DEPLOY_ENV or create $ROOT/.env." >&2
  exit 1
fi
case "$deploy_env" in
  /*) ;;
  *) deploy_env="$ROOT/$deploy_env" ;;
esac
if [ ! -f "$deploy_env" ]; then
  echo "Deploy env file does not exist: $deploy_env" >&2
  exit 1
fi

# Parse only the attestation option; preserve deploy planner arguments.
attestation_file="${RELEASE_ATTESTATION_FILE:-}"
bootstrap=false
forward=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --attestation)
      [ "$#" -ge 2 ] && [ -n "$2" ] || { echo "--attestation requires a path" >&2; exit 64; }
      attestation_file="$2"; shift 2 ;;
    --bootstrap) bootstrap=true; forward+=("$1"); shift ;;
    *) forward+=("$1"); shift ;;
  esac
done
# Read data without sourcing the env as executable shell or contacting Docker.
attestation_env_value() {
  node --input-type=module - "$deploy_env" "$1" <<'JS'
import { readFileSync } from 'node:fs';
const key = process.argv[3];
const lines = readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
let value = '';
for (const line of lines) {
  const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (match?.[1] === key) value = match[2].replace(/^(['"])(.*)\1$/, '$2');
}
process.stdout.write(value);
JS
}
export RELEASE_ATTESTATION_KEY="$(attestation_env_value RELEASE_ATTESTATION_KEY)"
export AUTH_SECRET="$(attestation_env_value AUTH_SECRET)"
attestation_file="${attestation_file:-$(attestation_env_value RELEASE_ATTESTATION_FILE)}"
if [ -z "$attestation_file" ] || [ ! -f "$attestation_file" ]; then
  if [ "$bootstrap" != true ] || [ "${CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION:-}" != YES ]; then
    echo "Missing release attestation; provide --attestation <path> or RELEASE_ATTESTATION_FILE. Bootstrap bypass requires CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION=YES." >&2
    exit 1
  fi
  echo "WARNING: explicitly authorized bootstrap without attestation." >&2
else
  node "$ROOT/scripts/release-attestation.mjs" verify "$attestation_file" "$release_sha"
fi

# Build and start only from an immutable archive of the approved commit. The
# checkout may move after the first gate, but it can no longer change the bytes
# supplied to Docker.
archive_root="$(mktemp -d "/tmp/cogentia-release-${release_sha:0:12}.XXXXXX")"
cleanup() {
  case "$archive_root" in
    /tmp/cogentia-release-*) rm -rf -- "$archive_root" ;;
    *) echo "Refusing to clean unexpected release archive path: $archive_root" >&2 ;;
  esac
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$ROOT" archive --format=tar "$release_sha" | tar -xf - -C "$archive_root"
printf '%s\n' "$release_sha" > "$archive_root/.cogentia-release-sha"

export COGENTIA_DEPLOY_ENV="$deploy_env"
export COGENTIA_RELEASE_SHA="$release_sha"
export COGENTIA_RELEASE_REPOSITORY="$ROOT"
if [ "${#forward[@]}" -eq 0 ]; then
  node "$archive_root/scripts/release-deploy.mjs"
else
  node "$archive_root/scripts/release-deploy.mjs" "${forward[@]}"
fi
