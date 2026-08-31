#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

usage() {
  echo "Usage: $0 <full-40-character-commit-sha>" >&2
  exit 64
}

if [ "$#" -ne 1 ]; then
  usage
fi

requested_sha="$1"
if ! [[ "$requested_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Release SHA must be a lowercase, full 40-character commit SHA; refs such as HEAD and branch names are refused." >&2
  exit 64
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Release SHA verification must run inside a Git worktree." >&2
  exit 1
fi

if [ -n "$(git status --porcelain=v1 --untracked-files=all)" ]; then
  echo "Refusing deployment from a dirty worktree; commit, stash, or remove every local change first." >&2
  exit 1
fi

if ! git cat-file -e "${requested_sha}^{commit}" 2>/dev/null; then
  echo "Release SHA does not name a commit available in this worktree." >&2
  exit 1
fi

resolved_sha="$(git rev-parse "${requested_sha}^{commit}")"
if [ "$resolved_sha" != "$requested_sha" ]; then
  echo "Release SHA did not resolve exactly to the requested commit." >&2
  exit 1
fi

head_sha="$(git rev-parse HEAD)"
if [ "$head_sha" != "$requested_sha" ]; then
  echo "Refusing deployment: HEAD ($head_sha) does not match requested release SHA ($requested_sha)." >&2
  exit 1
fi

echo "Release SHA verified: $requested_sha"
