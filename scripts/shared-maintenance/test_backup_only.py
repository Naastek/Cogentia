"""Offline orchestration tests: production paths/functions are replaced in a copy.

The real argument parser, lock, preflight ordering, strict exits and final branch
run unchanged. Backup workers are synthetic; no Docker, databases or old backups
are accessed. Linux flock is used for the contention test.
"""
import fcntl
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest


class BackupOnlyTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='backup-only-fixture-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.events = self.root / 'events'
        self.lock = self.root / 'backup.lock'
        self.old = self.root / 'old-backup'
        self.old.write_text('old backup must remain unchanged')
        source = Path(__file__).with_name('shared-project-daily-backup').read_text()
        for project in ('cogentia', 'trada', 'hwsc'):
            body = (f'backup_{project}() {{\n'
                    f'  printf "{project}\\n" >> "$FIXTURE_EVENTS"\n'
                    f'  if [[ "${{FAIL_PROJECT:-}}" == {project} ]]; then return 43; fi\n'
                    f'  printf "verified fixture\\n" > "$FIXTURE_ROOT/{project}.new"\n'
                    '}')
            pattern = rf'^backup_{project}\(\) \{{\n.*?^\}}'
            source, count = re.subn(pattern, lambda _: body, source, flags=re.M | re.S)
            self.assertEqual(count, 1)
        preflight = self.root / 'preflight'
        preflight.write_text('#!/bin/bash\nprintf "preflight\\n" >> "$FIXTURE_EVENTS"\nexit "${PREFLIGHT_EXIT:-0}"\n')
        preflight.chmod(0o700)
        retention = self.root / 'retention'
        retention.write_text('#!/bin/bash\nprintf "retention:%s\\n" "$*" >> "$FIXTURE_EVENTS"\nexit "${RETENTION_EXIT:-0}"\n')
        retention.chmod(0o700)
        source = source.replace('/run/lock/shared-project-backup.lock', str(self.lock))
        source = source.replace('/usr/local/libexec/shared-maintenance/backup-health.py', str(preflight))
        source = source.replace('/usr/local/sbin/shared-backup-retention', str(retention))
        self.script = self.root / 'daily'
        self.script.write_text(source)

    def run_backup(self, *args, **values):
        env = dict(os.environ, FIXTURE_ROOT=str(self.root), FIXTURE_EVENTS=str(self.events), **values)
        return subprocess.run(['bash', str(self.script), *args], env=env,
                              text=True, capture_output=True, timeout=10)

    def log(self):
        return self.events.read_text().splitlines() if self.events.exists() else []

    def test_backup_only_keeps_lock_preflight_workers_and_private_modes(self):
        result = self.run_backup('--backup-only')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['preflight', 'cogentia', 'trada', 'hwsc'])
        self.assertIn('retention skipped (backup-only)', result.stdout)
        self.assertNotIn('retention applied', result.stdout)
        for project in ('cogentia', 'trada', 'hwsc'):
            self.assertEqual((self.root / (project + '.new')).stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.old.read_text(), 'old backup must remain unchanged')

    def test_default_retains_original_retention_call(self):
        result = self.run_backup()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['preflight', 'cogentia', 'trada', 'hwsc', 'retention:--apply --lock-held'])
        self.assertIn('retention applied', result.stdout)

    def test_invalid_arguments_exit_before_lock_or_preflight(self):
        for args in [('--unknown',), ('--backup-only=true',), ('--backup-only', '--backup-only'), ('',)]:
            with self.subTest(args=args):
                result = self.run_backup(*args)
                self.assertEqual(result.returncode, 2)
                self.assertFalse(self.lock.exists())
                self.assertEqual(self.log(), [])

    def test_lock_contention_stops_before_preflight(self):
        with self.lock.open('w') as lock:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_backup('--backup-only')
        self.assertEqual(result.returncode, 75, result.stderr)
        self.assertEqual(self.log(), [])

    def test_preflight_failure_stops_before_backups(self):
        result = self.run_backup('--backup-only', PREFLIGHT_EXIT='42')
        self.assertEqual(result.returncode, 42)
        self.assertEqual(self.log(), ['preflight'])
        self.assertNotIn('daily-backup|complete', result.stdout)

    def test_each_worker_failure_stops_and_never_cleans(self):
        for index, project in enumerate(('cogentia', 'trada', 'hwsc')):
            with self.subTest(project=project):
                self.events.write_text('')
                result = self.run_backup('--backup-only', FAIL_PROJECT=project)
                self.assertEqual(result.returncode, 43)
                self.assertEqual(self.log(), ['preflight'] + list(('cogentia', 'trada', 'hwsc'))[:index+1])
                self.assertNotIn('daily-backup|complete', result.stdout)
                self.assertEqual(self.old.read_text(), 'old backup must remain unchanged')

    def test_default_retention_failure_is_not_reported_as_complete(self):
        result = self.run_backup(RETENTION_EXIT='44')
        self.assertEqual(result.returncode, 44)
        self.assertNotIn('daily-backup|complete', result.stdout)


if __name__ == '__main__':
    unittest.main()
