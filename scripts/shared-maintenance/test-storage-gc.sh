#!/usr/bin/env bash
set -euo pipefail
# Linux/GNU tools; only synthetic files and a recorded service stub are used.
base=$(mktemp -d /tmp/cogentia-storage-gc-test.XXXXXX)
trap 'rm -rf -- "$base"' EXIT
sed -n '/^prune_hwsc_image_cache()/,/^}/p' "$(dirname "$0")/shared-storage-gc" \
  | sed "s|/var/lib/hwsc/image-cache|$base/cache|g" > "$base/function.sh"
cat > "$base/run.sh" <<'RUN'
set -Eeuo pipefail
hwsc_image_cache_max_bytes=8000
hwsc_image_cache_trim_bytes=6000
hwsc_image_cache_max_keys=4096
hwsc_image_cache_trim_keys=2048
systemctl() {
  printf '%s\n' "$*" >> "$GC_TEST_LOG"
  if [[ "$1" == is-active ]]; then
    printf '%s\n' "$GC_TEST_STATE"
    [[ "$GC_TEST_STATE" == active ]]
  fi
}
curl() { return 0; }
source "$GC_TEST_FUNCTION"
prune_hwsc_image_cache
RUN
for scenario in active-failure inactive-failure active-success; do
  mkdir "$base/cache"
  extension=unknown
  [[ "$scenario" != active-success ]] || extension=jpg
  head -c 10000 /dev/zero > "$base/cache/synthetic.$extension"
  state=active
  [[ "$scenario" != inactive-failure ]] || state=inactive
  status=0
  GC_TEST_LOG="$base/$scenario.calls" GC_TEST_STATE="$state" GC_TEST_FUNCTION="$base/function.sh" \
    bash "$base/run.sh" > "$base/$scenario.output" 2>&1 || status=$?
  if [[ "$scenario" == active-success ]]; then
    [[ "$status" -eq 0 ]] || { cat "$base/$scenario.output"; exit 1; }
  else
    [[ "$status" -ne 0 ]] || { echo 'Expected unsupported entries to fail'; exit 1; }
  fi
  if [[ "$state" == active ]]; then
    [[ $(grep -c '^stop hwsc.service$' "$base/$scenario.calls") -eq 1 ]]
    [[ $(grep -c '^start hwsc.service$' "$base/$scenario.calls") -eq 1 ]] || {
      cat "$base/$scenario.output"; echo 'Previously active service was not restarted'; exit 1;
    }
  else
    ! grep -Eq '^(stop|start) ' "$base/$scenario.calls"
  fi
  rm -r -- "$base/cache"
done
echo 'PASS: active failure/success restart once; inactive failure never starts service'
