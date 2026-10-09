#!/usr/bin/env bash
set -euo pipefail
base=$(mktemp -d /tmp/cogentia-retention-test.XXXXXX)
trap 'rm -rf -- "$base"' EXIT
fail() { echo "$*" >&2; exit 1; }
log() { :; }
verify_cogentia_daily() { [[ ! -e "$1/INVALID" ]]; }
verify_trada_daily() { [[ ! -e "$1/INVALID" ]]; }
delete_tree() { printf '%s\n' "$2"; }
daily_keep=14
cogentia_daily_keep=7
trada_daily_keep=7
source <(sed -n '/^prune_daily_root()/,/^}/p' "$(dirname "$0")/shared-backup-retention")


for ((i=0;i<10;i++)); do
 n="daily-$(TZ=Asia/Shanghai date -d "$(TZ=Asia/Shanghai date +%F) -$i days" +%Y%m%d)"
 mkdir "$base/$n"
 printf 'policy_version=%s\n' "$([[ $i -lt 7 ]] && echo 3 || echo 2)" > "$base/$n/metadata.env"
done
[[ $(prune_daily_root "$base" trada | wc -l) -eq 3 ]]
[[ $(prune_daily_root "$base" cogentia | wc -l) -eq 3 ]]
# A clock rollback must not let a future backup displace today minus six days.
future="daily-$(TZ=Asia/Shanghai date -d "$(TZ=Asia/Shanghai date +%F) +1 day" +%Y%m%d)"
mkdir "$base/$future"
printf 'policy_version=3\n' > "$base/$future/metadata.env"
for kind in cogentia trada; do
  if (prune_daily_root "$base" "$kind") >"$base/future-log" 2>&1; then
    echo 'Future backup date was not rejected' >&2; exit 1
  fi
  if grep -q "^$base/daily-" "$base/future-log"; then
    echo 'Deletion planned before rejecting a future date' >&2; exit 1
  fi
done
rm -r -- "$base/$future"
latest="daily-$(TZ=Asia/Shanghai date +%Y%m%d)"
touch "$base/$latest/INVALID"
if (prune_daily_root "$base" cogentia) >"$base/log" 2>&1; then exit 1; fi
rm "$base/$latest/INVALID"
printf 'policy_version=2\n' > "$base/$latest/metadata.env"
if (prune_daily_root "$base" trada) >"$base/log" 2>&1; then exit 1; fi
mv "$base/$latest" "$base/missing"
if (prune_daily_root "$base" cogentia) >"$base/log" 2>&1; then exit 1; fi
echo 'PASS: seven dates, future-date refusal, legacy expiration, corrupt/missing retained backup and incomplete components'
