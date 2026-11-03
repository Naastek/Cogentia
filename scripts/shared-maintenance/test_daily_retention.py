"""Linux planner regression: extracted production functions, synthetic paths only.
Content verifiers are fixture stubs; checksum refusal is exercised with real sha256sum.
"""
import datetime
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

@unittest.skipUnless(sys.platform.startswith('linux'), 'GNU date/find and Bash 4 required')
class DailyRetentionTest(unittest.TestCase):
    def run_case(self, kind, names, invalid=None, linked=None):
        with tempfile.TemporaryDirectory(prefix='daily-retention-fixture-') as tmp:
            root = pathlib.Path(tmp)
            for name in names:
                item = root / name
                item.mkdir()
                (item / 'payload').write_text('fixture')
                digest = subprocess.check_output(['sha256sum', 'payload'], cwd=item, text=True)
                (item / 'SHA256SUMS').write_text(digest)
                if name == invalid:
                    (item / 'payload').write_text('corrupt')
            if linked:
                (root / linked).symlink_to(root / names[0], target_is_directory=True)
            source = pathlib.Path(__file__).with_name('shared-backup-retention').read_text()
            funcs = []
            for name in ('validate_daily_date', 'prune_daily_root', 'prune_trada_daily_root'):
                match = re.search(rf'^{name}\(\) \{{\n.*?^\}}', source, re.M | re.S)
                if match:
                    funcs.append(match.group())
            body = '\n'.join(funcs).replace('/var/backups/trada/daily', str(root))
            assert '/var/backups/' not in body and '/opt/' not in body
            script = '''set -euo pipefail
fail() { echo "$*" >&2; exit 1; }
log() { echo "$*" >&2; }
verify_cogentia_daily() { (cd "$1" && sha256sum --check --strict --status SHA256SUMS); }
verify_trada_daily() { verify_cogentia_daily "$1"; }
delete_tree() { echo "${2##*/}"; }
daily_keep=7; cogentia_daily_keep=7; trada_daily_keep=7
''' + body + ('\nprune_trada_daily_root\n' if kind == 'trada' else '\nprune_daily_root "$1" cogentia\n')
            return subprocess.run(['bash', '-c', script, 'fixture', str(root)], capture_output=True, text=True)

    def names(self, offsets, kind):
        today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
        return ['daily-' + (today-datetime.timedelta(days=i)).strftime('%Y%m%d') + ('-v4' if kind == 'trada' else '') for i in offsets]

    def test_missing_today_and_internal_gap_keep_latest_seven_dates(self):
        for kind in ('cogentia', 'trada'):
            names = self.names([1,2,4,5,6,7,8,9,10], kind)
            result = self.run_case(kind, names)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(set(result.stdout.splitlines()), set(names[-2:]))
            self.assertIn('warning', result.stderr)

    def test_fewer_than_seven_dates_keep_everything(self):
        for kind in ('cogentia', 'trada'):
            result = self.run_case(kind, self.names([2,5,9], kind))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, '')

    def test_all_revisions_in_retained_day_and_old_day(self):
        names = self.names(range(9), 'trada')
        names += [names[0]+'-r2', names[7]+'-r2']
        result = self.run_case('trada', names)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(set(result.stdout.splitlines()), {names[7], names[8], names[-1]})

    def test_revision_gap_and_legacy_only_refuse(self):
        for names in (self.names([0], 'trada') + [self.names([0], 'trada')[0]+'-r3'], self.names(range(9), 'cogentia')):
            result = self.run_case('trada', names)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')

    def test_legacy_days_never_count_as_complete(self):
        names = self.names([1,2,3], 'trada') + self.names(range(10), 'cogentia')
        result = self.run_case('trada', names)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, '')

    def test_symlink_and_unrecognized_daily_name_refuse(self):
        for kind in ('cogentia', 'trada'):
            names = self.names(range(9), kind)
            result = self.run_case(kind, names, linked=self.names([10], kind)[0])
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')
            result = self.run_case(kind, names + ['daily-unknown'])
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')

    def test_future_invalid_date_and_late_corruption_refuse_before_planning(self):
        for kind in ('cogentia', 'trada'):
            for bad in (self.names([-1], kind)[0], 'daily-20260230'+('-v4' if kind=='trada' else '')):
                result = self.run_case(kind, self.names(range(10), kind)+[bad])
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, '')
            names = self.names(range(10), kind)
            result = self.run_case(kind, names, invalid=names[-1])
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')

if __name__ == '__main__': unittest.main()
