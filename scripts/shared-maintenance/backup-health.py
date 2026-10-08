#!/usr/bin/env python3
"""Local-only backup telemetry. Never deletes backups or sends notifications."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zoneinfo import ZoneInfo

GIB = 1024 ** 3
ROOTS = {name: Path('/var/backups') / name / 'daily' for name in ('cogentia', 'trada', 'hwsc')}
FLOOR = 6 * GIB
STATE = Path('/var/lib/shared-maintenance')
BACKUP_TIMEZONE = ZoneInfo('Asia/Shanghai')


def tree_bytes(root):
    total = 0
    for parent, dirs, files in os.walk(root, followlinks=False):
        if any((Path(parent) / name).is_symlink() for name in dirs + files):
            raise ValueError('symlink in backup tree')
        total += sum((Path(parent) / name).stat().st_size for name in files)
    return total


def daily_dates(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError('missing or unsafe daily root')
    result = {}
    for path in root.glob('daily-*'):
        date = dt.datetime.strptime(path.name, 'daily-%Y%m%d').date()
        if not path.is_dir() or path.is_symlink():
            raise ValueError('unsafe daily entry')
        result[date] = path
    return result


def required_dates(now, keep=7, *, today_published=False):
    now = now.astimezone(BACKUP_TIMEZONE)
    # Backup starts at 03:30 + jitter and has a two-hour timeout. Allow until 06:00.
    # Once today's verified stage is published, retention keeps today + six days.
    # Requiring yesterday + six days then would falsely flag normal expiration.
    end = now.date() - dt.timedelta(days=now.hour < 6 and not today_published)
    return [end - dt.timedelta(days=offset) for offset in range(keep)]


def published_today(name, dates, today):
    root = dates.get(today)
    if root is None:
        return False
    checksums = root / 'SHA256SUMS'
    if checksums.is_symlink() or not checksums.is_file() or checksums.stat().st_size == 0:
        return False
    # The daily writer verifies the stage before its atomic rename. This is a
    # publication-marker check, not a substitute for full checksum validation.
    return name != 'trada' or 'policy_version=3' in (root / 'metadata.env').read_text().splitlines()


def capacity(free, latest_bytes):
    # Existing full sets remain intact while the new staged set is being built.
    estimate = max(3 * GIB, 2 * latest_bytes)
    return {'available_bytes': free, 'reserve_bytes': FLOOR,
            'estimated_stage_bytes': estimate, 'required_bytes': FLOOR + estimate,
            'safe_to_start': free >= FLOOR + estimate}


def inspect(now):
    now = now.astimezone(BACKUP_TIMEZONE)
    issues, daily, latest_bytes = [], {}, 0
    for name, root in ROOTS.items():
        try:
            dates = daily_dates(root)
            latest = max(dates) if dates else None
            if latest:
                latest_bytes += tree_bytes(dates[latest])
            expected = required_dates(now, today_published=published_today(name, dates, now.date()))
            missing = [d.isoformat() for d in expected if d not in dates]
            if missing:
                issues.append(name + ':missing-dates')
            if latest and latest > now.date():
                issues.append(name + ':future-date')
            if latest and not (dates[latest] / 'SHA256SUMS').is_file():
                issues.append(name + ':missing-checksums')
            if name == 'trada' and latest:
                if 'policy_version=3' not in (dates[latest] / 'metadata.env').read_text().splitlines():
                    issues.append('trada:incomplete-coverage')
            daily[name] = {'latest': latest.isoformat() if latest else None, 'missing_dates': missing,
                           'set_count': len(dates)}
            if len(dates) > (14 if name == 'hwsc' else 7):
                issues.append(name + ':retention-backlog')
        except (OSError, ValueError) as exc:
            issues.append(name + ':inspection-failed:' + type(exc).__name__)
    disk = capacity(shutil.disk_usage('/var/backups').free, latest_bytes)
    if not disk['safe_to_start']:
        issues.append('disk:insufficient-backup-headroom')
    usage = shutil.disk_usage('/var/backups')
    if usage.free / usage.total < .20:
        issues.append('disk:less-than-20-percent-free')
    units = {}
    for unit in ('shared-project-daily-backup.service', 'shared-storage-gc.service'):
        result = subprocess.run(['systemctl', 'show', unit, '-p', 'Result', '-p', 'ActiveState'],
                                capture_output=True, text=True, timeout=10)
        fields = dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)
        units[unit] = fields
        if result.returncode or fields.get('Result') != 'success':
            issues.append(unit + ':failed-or-unknown')
    logging = {}
    for container in ('cogentia-staging-postgres-1', 'stoka-postgres-1', 'richer-postgres-1'):
        checked = subprocess.run(['docker', 'inspect', '--format', '{{json .HostConfig.LogConfig}}', container],
                                 capture_output=True, text=True, timeout=10)
        try:
            config = json.loads(checked.stdout)
        except ValueError:
            config = None
        logging[container] = config
        if checked.returncode or config != {'Type': 'json-file', 'Config': {'max-size': '10m', 'max-file': '3'}}:
            issues.append(container + ':logging-limit-drift')
    lock = Path('/tmp/cogentia-release-cogentia-staging.lock')
    if lock.exists() and now.timestamp() - lock.stat().st_mtime > 2 * 3600:
        issues.append('release:lock-older-than-two-hours')
    for name, root in ROOTS.items():
        for stage in root.glob('.stage-*'):
            if now.timestamp() - stage.stat().st_mtime > 2 * 3600:
                issues.append(name + ':abandoned-stage-review-required')
    return {'checked_at': now.isoformat(), 'status': 'attention' if issues else 'ok',
            'issues': issues, 'capacity': disk, 'daily': daily, 'units': units, 'logging': logging,
            'notification_delivery': 'local-only; no external destination configured',
            'integrity_scope': 'metadata monitoring; full checksum validation remains in daily backup/retention'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--preflight', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    report = inspect(dt.datetime.now(ZoneInfo('Asia/Shanghai')))
    if args.preflight:
        # Missing today's backup is expected before creation; capacity/root failures are not.
        safe = report['capacity']['safe_to_start'] and not any('inspection-failed' in x for x in report['issues'])
        print(json.dumps({'preflight': 'pass' if safe else 'blocked', 'capacity': report['capacity']}))
        return 0 if safe else 1
    STATE.mkdir(mode=0o700, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=STATE, prefix='.health-', delete=False) as file:
        json.dump(report, file, indent=2)
        file.write('\n')
        file.flush()
        os.fsync(file.fileno())
        temporary = file.name
    os.replace(temporary, STATE / 'backup-health.json')
    print(json.dumps(report))
    return 0 if report['status'] == 'ok' else 1


if __name__ == '__main__':
    raise SystemExit(main())
