"""Linux-only orchestration regression with real flock and synthetic backups.

The production parser, shared/deployment lock acquisition and execute_plan run
unchanged. Each planner is replaced by an isolated synthetic worker; every
absolute operational root is rebound below a task-owned TemporaryDirectory.
No production backups, Docker, database or service commands are used.
"""
import fcntl
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(sys.platform.startswith('linux'), 'requires Linux flock and GNU filesystem tools')
class RetentionCategoriesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='retention-category-fixture-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.events = self.root / 'events'
        self.shared_lock = self.root / 'shared.lock'
        self.deploy = self.root / 'trada-deploy'
        self.deploy.mkdir()
        self.deploy_lock = self.deploy / 'deploy.lock'
        self.deploy_lock.touch()
        self.backups = self.root / 'backups'
        self.backups.mkdir()
        self.survivors = []
        for label in ('daily-cogentia', 'daily-trada', 'daily-hwsc', 'checkpoint-cogentia', 'checkpoint-trada', 'release-cogentia'):
            p = self.backups / ('remove-' + label)
            p.mkdir()
            (p / 'data').write_text(label)
            self.survivors.append(p)
        source_path = Path(os.environ.get('RETENTION_TEST_SOURCE', str(Path(__file__).with_name('shared-backup-retention'))))
        source = source_path.read_text()
        functions = {
            'prune_daily_root': 'daily-$2',
            'prune_trada_daily_root': 'daily-trada',
            'prune_cogentia_checkpoints': 'checkpoint-cogentia',
            'prune_trada_checkpoints': 'checkpoint-trada',
        }
        for function, label in functions.items():
            body = (f'{function}() {{\n'
                    f'  local label="{label}"\n'
                    '  printf "%s\\n" "$label" >> "$FIXTURE_EVENTS"\n'
                    '  [[ "${FAIL_PLANNER:-}" != "$label" ]] || fail "fixture invalid $label"\n'
                    '  if [[ "${ASSERT_DEPLOY_LOCK:-}" == 1 && "$label" == checkpoint-trada ]]; then python3 "$FIXTURE_ASSERT_LOCK"; fi\n'
                    '  delete_tree "$FIXTURE_BACKUPS" "$FIXTURE_BACKUPS/remove-$label" "$label"\n'
                    '}')
            source, count = re.subn(rf'^{function}\(\) \{{\n.*?^\}}', lambda _: body,
                                    source, flags=re.M | re.S)
            self.assertEqual(count, 1, function)
        helper_root = self.root / 'helpers'
        helper_root.mkdir()
        helper = helper_root / 'cogentia-release-retention-plan.py'
        helper.write_text('import os\nfrom pathlib import Path\nPath(os.environ["FIXTURE_EVENTS"]).open("a").write("release-cogentia\\n")\n')
        for old, new in {
            '/run/lock/shared-project-backup.lock': str(self.shared_lock),
            '/etc/shared-project-backup-policy.conf': str(self.root / 'policy.conf'),
            '/opt/trada/.trada-deploy': str(self.deploy),
            '/var/backups': str(self.backups),
            '/usr/local/libexec/shared-maintenance': str(helper_root),
            '/tmp/cogentia-release-cogentia-staging.lock': str(self.root / 'cogentia.lock'),
        }.items():
            source = source.replace(old, new)
            self.assertNotIn(old, source)
        self.assert_lock = self.root / 'assert-lock.py'
        self.assert_lock.write_text('import fcntl, os\nfrom pathlib import Path\nf=Path(os.environ["FIXTURE_DEPLOY_LOCK"]).open("r+")\ntry: fcntl.flock(f.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: pass\nelse: raise SystemExit("Trada deploy lock not held during planning")\n')
        self.script = self.root / 'retention'
        self.script.write_text(source)
        self.assertEqual(subprocess.run(['bash', '-n', str(self.script)], capture_output=True).returncode, 0)

    def run_retention(self, *args, inherit=False, **values):
        env = dict(os.environ, FIXTURE_EVENTS=str(self.events), FIXTURE_BACKUPS=str(self.backups),
                   FIXTURE_ASSERT_LOCK=str(self.assert_lock), FIXTURE_DEPLOY_LOCK=str(self.deploy_lock), **values)
        if inherit:
            # Emulate the writer's inherited open-file descriptions, not merely
            # another descriptor pointing at the same path.
            command = ['bash', '-c', 'exec 9>"$1"; flock -n 9; exec 8>"$2"; flock -n 8; shift 2; bash "$@"', 'writer', str(self.shared_lock), str(self.deploy_lock), str(self.script), *args]
        else:
            command = ['bash', str(self.script), *args]
        return subprocess.run(command, env=env, capture_output=True, text=True, timeout=10)

    def log(self):
        return self.events.read_text().splitlines() if self.events.exists() else []

    def test_checkpoint_does_not_run_daily_and_dry_run_preserves_all_files(self):
        result = self.run_retention('--project=trada', '--category=checkpoint', '--dry-run', FAIL_PLANNER='daily-trada')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['checkpoint-trada'])
        self.assertTrue(all(p.exists() for p in self.survivors))
        self.assertIn('would-delete|checkpoint-trada', result.stdout)

    def test_checkpoint_apply_deletes_only_verified_checkpoint_fixture(self):
        result = self.run_retention('--project=trada', '--category=checkpoint', '--apply', FAIL_PLANNER='daily-trada')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.backups / 'remove-checkpoint-trada').exists())
        self.assertTrue((self.backups / 'remove-daily-trada').exists())

    def test_default_all_still_requires_daily_before_any_deletion(self):
        result = self.run_retention('--project=trada', '--apply', FAIL_PLANNER='daily-trada')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.log(), ['daily-trada'])
        self.assertTrue(all(p.exists() for p in self.survivors))

    def test_checkpoint_validation_failure_never_executes_partial_plan(self):
        result = self.run_retention('--project=trada', '--apply', FAIL_PLANNER='checkpoint-trada')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.log(), ['daily-trada', 'checkpoint-trada'])
        self.assertTrue(all(p.exists() for p in self.survivors))

    def test_daily_category_does_not_need_deploy_lock_or_run_checkpoint(self):
        with self.deploy_lock.open('r+') as held:
            fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_retention('--project=trada', '--category=daily', '--dry-run')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['daily-trada'])

    def test_deployment_contention_refuses_before_planning_and_deletes_nothing(self):
        with self.deploy_lock.open('r+') as held:
            fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_retention('--project=trada', '--apply')
        self.assertEqual(result.returncode, 75, result.stderr)
        self.assertEqual(self.log(), [])
        self.assertTrue(all(p.exists() for p in self.survivors))
        retry = self.run_retention('--project=trada', '--category=checkpoint', '--dry-run')
        self.assertEqual(retry.returncode, 0, retry.stderr)

    def test_inherited_writer_shared_and_deploy_locks_are_reused_without_deadlock(self):
        result = self.run_retention('--project=trada', '--category=checkpoint', '--lock-held', '--dry-run', inherit=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['checkpoint-trada'])

    def test_deploy_lock_remains_held_during_checkpoint_validation(self):
        result = self.run_retention('--project=trada', '--category=checkpoint', '--dry-run', ASSERT_DEPLOY_LOCK='1')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['checkpoint-trada'])

    def test_symlinked_deploy_lock_is_rejected_without_planning(self):
        self.deploy_lock.unlink()
        other = self.root / 'other-lock'
        other.touch()
        self.deploy_lock.symlink_to(other)
        result = self.run_retention('--project=trada', '--category=checkpoint', '--apply')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.log(), [])
        self.assertTrue(all(p.exists() for p in self.survivors))

    def test_shared_lock_contention_refuses_before_planning(self):
        with self.shared_lock.open('w') as held:
            fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_retention('--project=trada', '--category=checkpoint', '--apply')
        self.assertEqual(result.returncode, 75, result.stderr)
        self.assertEqual(self.log(), [])

    def test_invalid_category_and_hwsc_checkpoint_refuse_before_locks(self):
        for args in [('--category=bad',), ('--category=daily', '--category=daily'),
                     ('--project=hwsc', '--category=checkpoint'),
                     ('--category=checkpoint', '--cogentia-trada-only')]:
            with self.subTest(args=args):
                result = self.run_retention(*args)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertFalse(self.shared_lock.exists())
                self.assertEqual(self.log(), [])

    def test_unrelated_inherited_fd8_is_rejected(self):
        wrong = self.root / 'unrelated-lock'
        command = ['bash', '-c', 'exec 9>"$1"; flock -n 9; exec 8>"$2"; shift 2; bash "$@"',
                   'writer', str(self.shared_lock), str(wrong), str(self.script),
                   '--project=trada', '--category=checkpoint', '--lock-held', '--apply']
        result = subprocess.run(command, env=dict(os.environ, FIXTURE_EVENTS=str(self.events),
                                FIXTURE_BACKUPS=str(self.backups)), capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('unexpected inherited', result.stderr)
        self.assertEqual(self.log(), [])
        self.assertTrue(all(p.exists() for p in self.survivors))

    def test_default_aggregate_preserves_planner_order_and_validation_scope(self):
        result = self.run_retention('--dry-run')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['daily-cogentia', 'daily-trada', 'release-cogentia',
                                     'daily-hwsc', 'checkpoint-cogentia', 'checkpoint-trada'])
        self.assertTrue(all(p.exists() for p in self.survivors))

    def test_cogentia_daily_does_not_take_release_lock(self):
        (self.root / 'cogentia.lock').mkdir()
        result = self.run_retention('--project=cogentia', '--category=daily')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['daily-cogentia'])

    def test_aggregate_checkpoint_runs_only_checkpoint_planners(self):
        result = self.run_retention('--category=checkpoint', '--dry-run')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log(), ['release-cogentia', 'checkpoint-cogentia', 'checkpoint-trada'])


if __name__ == '__main__':
    unittest.main()
