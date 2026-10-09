#!/usr/bin/env bash
# Explicit, same-host database drill; no application containers or outbound network.
set -Eeuo pipefail
selected=${2:-all}
[[ "$selected" =~ ^(all|cogentia|stoka|richer)$ ]] || exit 2
projects=()
for candidate in cogentia stoka richer; do
  if [[ "$selected" == all || "$selected" == "$candidate" ]]; then projects+=("$candidate"); fi
done
if [[ ${1:-} == --plan ]]; then printf '%s\n' "${projects[@]}"; exit 0; fi
[[ ${1:-} == --apply && $EUID -eq 0 ]] || { echo 'Usage: sudo bash restore-drill.sh --apply [all|cogentia|stoka|richer]'; exit 2; }
umask 077
exec 9>/run/lock/shared-project-backup.lock
flock -n 9 || exit 75
/usr/local/libexec/shared-maintenance/backup-health.py --preflight
run="cogentia-restore-drill-$(date -u +%Y%m%dT%H%M%SZ)"
report="/var/lib/shared-maintenance/$run"
install -d -m 700 "$report"
active=''
cleanup() { if [[ -n "$active" ]]; then docker stop -t 15 "$active" >/dev/null || true; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
restore_one() {
  local label=$1 image=$2 dump=$3 name="$run-$1" volume="$run-$1-data" pid status=0
  [[ -f "$dump" && ! -L "$dump" ]] || return 1
  # Local images only; no registry pull. No ports, DNS, production mounts or credentials.
  (( $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) >= 1572864 )) || { echo "drill|blocked|insufficient-memory-headroom"; return 1; }
  docker image inspect "$image" >/dev/null
  docker volume create --label purpose=isolated-restore-drill --label "run=$run" "$volume" >/dev/null
  docker run -d --pull=never --name "$name" --label "run=$run" --network none \
    --memory 1g --memory-swap 1g --cpus .5 --pids-limit 128 \
    --log-driver json-file --log-opt max-size=10m --log-opt max-file=2 \
    -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=cogentia_local \
    -v "$volume:/var/lib/postgresql/data" "$image" -c shared_buffers=16MB -c work_mem=1MB -c maintenance_work_mem=16MB >/dev/null
  active=$name
  for attempt in {1..60}; do
    if docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d cogentia_local >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d cogentia_local >/dev/null
  docker exec -i "$name" pg_restore --exit-on-error --no-owner --no-privileges -U postgres -d cogentia_local \
    < "$dump" > "$report/$label-restore.log" 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    available=$(df -B1 --output=avail /var/backups | tail -1 | tr -d ' ')
    if (( available < 9663676416 || $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) < 393216 )); then
      echo "drill|aborted|disk-reserve|$label"
      docker stop -t 10 "$name" >/dev/null
      wait "$pid" || true
      return 1
    fi
    sleep 3
  done
  wait "$pid" || status=$?
  if (( status != 0 )); then echo "drill|failed|restore|$label|private-log=$report/$label-restore.log"; return "$status"; fi
  docker exec "$name" psql -X -U postgres -d cogentia_local -v ON_ERROR_STOP=1 -At \
    -c "SELECT 'public_tables=' || count(*) FROM pg_tables WHERE schemaname='public'; SELECT 'unvalidated_constraints=' || count(*) FROM pg_constraint WHERE NOT convalidated;" \
    > "$report/$label-summary.txt"
  # Actually scan every public table without returning any business rows or secrets.
  docker exec -i "$name" psql -X -U postgres -d cogentia_local -v ON_ERROR_STOP=1 > "$report/$label-read-check.txt" <<'SQL'
DO $$ DECLARE r record; n bigint; BEGIN
FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname='public' LOOP
EXECUTE format('SELECT count(*) FROM %I.%I',r.schemaname,r.tablename) INTO n;
END LOOP; END $$;
SQL
  docker stop -t 15 "$name" >/dev/null
  active=''
  printf 'drill|restored-and-read|%s|stopped=%s|retained-volume=%s\n' "$label" "$name" "$volume"
  cat "$report/$label-summary.txt"
}
day=$(TZ=Asia/Shanghai date +%Y%m%d)
for backup_project in cogentia trada; do
  (cd "/var/backups/$backup_project/daily/daily-$day" && sha256sum --check --strict --status SHA256SUMS)
done
for project in "${projects[@]}"; do
  case "$project" in
    cogentia) restore_one cogentia postgres:17-alpine "/var/backups/cogentia/daily/daily-$day/database.dump" ;;
    stoka) restore_one stoka postgres:16 "/var/backups/trada/daily/daily-$day/stoka.dump" ;;
    richer) restore_one richer postgres:16 "/var/backups/trada/daily/daily-$day/trada-richer-daily-$day/database.dump" ;;
  esac
done
echo "drill|database-layer-complete|report=$report|not-an-application-login-test"
