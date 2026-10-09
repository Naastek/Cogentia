#!/usr/bin/env bash
set -Eeuo pipefail
[[ ${1:-} == --apply && $EUID -eq 0 ]] || { echo 'Usage: sudo bash install.sh --apply'; exit 2; }
cd -- "$(dirname -- "$0")"
umask 077
exec 9>/run/lock/shared-project-backup.lock
flock -n 9 || { echo 'Backup/retention is active; installation refused'; exit 75; }
sha256sum --check --strict BASELINE.sha256
python3 -B -m unittest discover -s . -p 'test_*.py'
bash test-daily.sh
bash test-storage-gc.sh
bash -n shared-project-daily-backup shared-backup-retention shared-storage-gc
rollback="/var/backups/shared-maintenance/hardening-$(date -u +%Y%m%dT%H%M%SZ)-$$"
install -d -m 700 "$rollback" /usr/local/libexec/shared-maintenance /etc/shared-maintenance
save_install() {
  local source=$1 target=$2 mode=$3
  if [[ -e "$target" ]]; then cp --parents -- "$target" "$rollback"; fi
  install -m "$mode" "$source" "$target.new"
  mv -f -- "$target.new" "$target"
}
for name in shared-project-daily-backup shared-backup-retention shared-storage-gc; do
  save_install "$name" "/usr/local/sbin/$name" 755
done
for name in cogentia-release-retention-plan.py verify-backup-manifest.mjs backup-health.py; do
  save_install "$name" "/usr/local/libexec/shared-maintenance/$name" 755
done
save_install shared-project-backup-policy.conf /etc/shared-project-backup-policy.conf 600
save_install postgres-logging.override.yml /etc/shared-maintenance/postgres-logging.override.yml 600
for name in shared-project-daily-backup.service shared-project-daily-backup.timer shared-storage-gc.service shared-storage-gc.timer shared-backup-health.service shared-backup-health.timer; do
  save_install "$name" "/etc/systemd/system/$name" 644
done
sha256sum shared-* backup-health.py cogentia-release-retention-plan.py verify-backup-manifest.mjs postgres-logging.override.yml > /etc/shared-maintenance/source-sha256.txt
systemd-analyze verify shared-backup-health.service shared-backup-health.timer shared-project-daily-backup.service shared-storage-gc.service
systemctl daemon-reload
systemctl enable --now shared-backup-health.timer
# An attention result is observable, not an installation failure or fake success.
systemctl start shared-backup-health.service || true
echo "Installed without restarting application/database services. Rollback files: $rollback"
cat /var/lib/shared-maintenance/backup-health.json
