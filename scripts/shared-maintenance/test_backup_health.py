import datetime as dt
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from unittest import mock
from types import SimpleNamespace
from zoneinfo import ZoneInfo

spec = importlib.util.spec_from_file_location('health', Path(__file__).with_name('backup-health.py'))
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


class HealthTest(unittest.TestCase):
    def inspect_fixture(self, now, dates, *, name='cogentia', incomplete=None,
                        policy='4', stage=False):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for date in dates:
                directory = root / (date.strftime('daily-%Y%m%d') + ('-v4' if name == 'trada' and policy == '4' else ''))
                directory.mkdir()
                if date != incomplete:
                    (directory / 'SHA256SUMS').write_text('fixture-checksum')
                if name == 'trada':
                    (directory / 'metadata.env').write_text('policy_version=' + policy + '\n')
            if stage:
                (root / '.stage-unpublished').mkdir()
            before = sorted(root.iterdir())

            def command(args, **kwargs):
                output = ('Result=success\nActiveState=inactive\nLoadState=loaded\nExecMainExitTimestamp=fixture\n' if args[0] == 'systemctl'
                          else '{"Type":"json-file","Config":{"max-size":"10m","max-file":"3"}}')
                return SimpleNamespace(returncode=0, stdout=output)

            with mock.patch.object(health, 'ROOTS', {name: root}), \
                    mock.patch.object(health.subprocess, 'run', side_effect=command), \
                    mock.patch.object(health.shutil, 'disk_usage',
                                      return_value=SimpleNamespace(free=20*health.GIB, total=60*health.GIB)):
                result = health.inspect(now)
            self.assertEqual(sorted(root.iterdir()), before)
            return result

    def test_early_published_backup_accepts_today_and_previous_six_days(self):
        for name in ('cogentia', 'trada'):
            for date in (dt.date(2026, 10, 8), dt.date(2026, 10, 1), dt.date(2027, 1, 1)):
                with self.subTest(name=name, date=date):
                    now = dt.datetime.combine(date, dt.time(3, 34), ZoneInfo('Asia/Shanghai'))
                    dates = [date - dt.timedelta(days=i) for i in range(7)]
                    result = self.inspect_fixture(now, dates, name=name)
                    self.assertEqual(result['status'], 'ok', result['issues'])
                    self.assertEqual(result['daily'][name]['missing_dates'], [])

    def test_unpublished_backup_retains_yesterday_window_until_deadline(self):
        now = dt.datetime(2026, 10, 1, 5, 59, tzinfo=ZoneInfo('Asia/Shanghai'))
        dates = [dt.date(2026, 9, 30) - dt.timedelta(days=i) for i in range(7)]
        self.assertEqual(self.inspect_fixture(now, dates, stage=True)['status'], 'ok')
        after = self.inspect_fixture(now.replace(hour=6, minute=0), dates)
        self.assertEqual(after['daily']['cogentia']['missing_dates'], ['2026-10-01'])

    def test_early_success_does_not_hide_a_real_gap(self):
        now = dt.datetime(2026, 10, 1, 3, 34, tzinfo=ZoneInfo('Asia/Shanghai'))
        dates = [now.date() - dt.timedelta(days=i) for i in range(7) if i != 3]
        result = self.inspect_fixture(now, dates)
        self.assertEqual(result['daily']['cogentia']['missing_dates'], ['2026-09-28'])
        self.assertEqual(result['status'], 'attention')

    def test_incomplete_today_does_not_advance_the_window(self):
        now = dt.datetime(2026, 10, 8, 3, 34, tzinfo=ZoneInfo('Asia/Shanghai'))
        dates = [now.date() - dt.timedelta(days=i) for i in range(7)]
        result = self.inspect_fixture(now, dates, incomplete=now.date())
        self.assertEqual(result['daily']['cogentia']['missing_dates'], ['2026-10-01'])
        self.assertIn('cogentia:missing-checksums', result['issues'])
        trada = self.inspect_fixture(now, dates, name='trada', policy='2')
        self.assertEqual(trada['daily']['trada']['missing_dates'],
                         [d.isoformat() for d in health.required_dates(now)])
        self.assertIn('trada:incomplete-coverage', trada['issues'])

    def test_monitor_uses_shanghai_calendar_for_utc_input(self):
        now = dt.datetime(2026, 9, 30, 19, 34, tzinfo=dt.timezone.utc)
        dates = [dt.date(2026, 10, 1) - dt.timedelta(days=i) for i in range(7)]
        result = self.inspect_fixture(now, dates)
        self.assertEqual(result['status'], 'ok', result['issues'])
        self.assertTrue(result['checked_at'].startswith('2026-10-01T03:34:'))
        self.assertEqual(health.required_dates(now),
                         health.required_dates(now.astimezone(ZoneInfo('Asia/Shanghai'))))

    def test_future_set_cannot_substitute_for_today_or_hide_a_gap(self):
        now = dt.datetime(2026, 10, 8, 3, 34, tzinfo=ZoneInfo('Asia/Shanghai'))
        dates = [now.date() - dt.timedelta(days=i) for i in range(1, 7)]
        dates.append(now.date() + dt.timedelta(days=1))
        result = self.inspect_fixture(now, dates)
        self.assertIn('cogentia:future-date', result['issues'])
        self.assertEqual(result['daily']['cogentia']['missing_dates'], ['2026-10-01'])

    def test_empty_or_symlinked_checksum_is_not_a_publication_marker(self):
        today = dt.date(2026, 10, 8)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            marker = root / 'SHA256SUMS'
            marker.write_text('')
            self.assertFalse(health.published_today('cogentia', {today: root}, today))
            marker.unlink()
            other = root / 'other'
            other.write_text('fixture-checksum')
            marker.symlink_to(other)
            self.assertFalse(health.published_today('cogentia', {today: root}, today))


    def test_v4_revisions_choose_latest_without_hiding_legacy_sets(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ('daily-20261025-v4-r10', 'daily-20261025',
                         'daily-20261025-v4-r2', 'daily-20261025-v4',
                         'daily-20261024',
                         *(f'daily-20261025-v4-r{i}' for i in range(3, 10))):
                (root / name).mkdir()
            dates = health.daily_dates(root, project='trada')
            self.assertEqual(dates[dt.date(2026, 10, 25)].name, 'daily-20261025-v4-r10')
            self.assertEqual(dates[dt.date(2026, 10, 24)].name, 'daily-20261024')
            self.assertEqual(len(list(root.iterdir())), 12)

    def test_v4_preflight_allows_new_backup_and_preserves_capacity_guard(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261025-v4').mkdir()
            with mock.patch.object(health, 'ROOTS', {'trada': root}), \
                    mock.patch.object(health.shutil, 'disk_usage', return_value=SimpleNamespace(free=9*health.GIB)):
                self.assertEqual(health.project_preflight('trada')['preflight'], 'pass')
            with mock.patch.object(health, 'ROOTS', {'trada': root}), \
                    mock.patch.object(health.shutil, 'disk_usage', return_value=SimpleNamespace(free=9*health.GIB-1)):
                report = health.project_preflight('trada')
                self.assertEqual(report['preflight'], 'blocked')
                self.assertEqual(report['capacity']['required_bytes'], 9*health.GIB)

    def test_legacy_trada_policy_does_not_fill_current_coverage(self):
        now = dt.datetime(2026, 11, 3, 12, tzinfo=ZoneInfo('Asia/Shanghai'))
        dates = [now.date() - dt.timedelta(days=i) for i in range(7)]
        result = self.inspect_fixture(now, dates, name='trada', policy='3')
        self.assertEqual(len(result['daily']['trada']['missing_dates']), 7)
        self.assertIn('trada:incomplete-coverage', result['issues'])

    def test_v4_unknown_revision_date_and_symlink_fail_closed(self):
        names = ['daily-20261025-v4-r1', 'daily-20261025-v4-r02',
                 'daily-20261025-v4-r1000001', 'daily-20261025-v5',
                 'daily-20260230-v4', 'daily-20261025-v4-extra']
        for name in names:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                (root / name).mkdir()
                with self.assertRaises(ValueError):
                    health.daily_dates(root, project='trada')
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261025-v4').symlink_to(root, target_is_directory=True)
            with self.assertRaises(ValueError):
                health.daily_dates(root, project='trada')

    def test_legacy_symlink_is_rejected_even_when_shadowed_by_v4(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261103-v4').mkdir()
            (root / 'daily-20261103').symlink_to(root, target_is_directory=True)
            with self.assertRaises(ValueError):
                health.daily_dates(root, project='trada')

    def test_latest_revision_cannot_fall_back_to_older_complete_marker(self):
        today = dt.date(2026, 11, 3)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            good = root / 'daily-20261103-v4'
            good.mkdir()
            (good / 'SHA256SUMS').write_text('fixture')
            (good / 'metadata.env').write_text('policy_version=4\n')
            (root / 'daily-20261103-v4-r2').mkdir()
            dates = health.daily_dates(root, project='trada')
            self.assertFalse(health.published_today('trada', dates, today))

    def test_revision_history_gap_is_rejected_like_writer_and_retention(self):
        for names in [('daily-20261103-v4-r2',),
                      ('daily-20261103-v4', 'daily-20261103-v4-r3')]:
            with self.subTest(names=names), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                for name in names:
                    (root / name).mkdir()
                with self.assertRaisesRegex(ValueError, 'revision history has a gap'):
                    health.daily_dates(root, project='trada')
                with mock.patch.object(health, 'ROOTS', {'trada': root}):
                    self.assertEqual(health.project_preflight('trada')['preflight'], 'blocked')

    def test_monitor_reports_physical_sets_and_legacy_review_separately(self):
        now = dt.datetime(2026, 11, 3, 12, tzinfo=ZoneInfo('Asia/Shanghai'))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ('daily-20261103', 'daily-20261103-v4',
                         *(f'daily-20261103-v4-r{i}' for i in range(2, 11))):
                entry = root / name
                entry.mkdir()
                (entry / 'SHA256SUMS').write_text('fixture')
                (entry / 'metadata.env').write_text('policy_version=4\n' if '-v4' in name else 'policy_version=3\n')
            with mock.patch.object(health, 'ROOTS', {'trada': root}), \
                    mock.patch.object(health.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout='')), \
                    mock.patch.object(health.shutil, 'disk_usage', return_value=SimpleNamespace(free=20*health.GIB, total=60*health.GIB)):
                result = health.inspect(now)
            self.assertEqual(result['daily']['trada']['set_count'], 11)
            self.assertEqual(result['daily']['trada']['date_count'], 1)
            self.assertEqual(result['daily']['trada']['legacy_set_count'], 1)
            self.assertEqual(result['daily']['trada']['revision_set_count'], 9)
            self.assertIn('trada:legacy-review-required', result['issues'])
            self.assertNotIn('trada:retention-backlog', result['issues'])
            self.assertEqual(len(list(root.iterdir())), 11)

    def test_seven_days_plus_revision_is_allowed_but_older_day_is_backlog(self):
        now = dt.datetime(2026, 11, 3, 12, tzinfo=ZoneInfo('Asia/Shanghai'))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            names = [(now.date() - dt.timedelta(days=i)).strftime('daily-%Y%m%d-v4') for i in range(7)]
            names.append('daily-20261103-v4-r2')
            def write_set(name):
                entry = root / name
                entry.mkdir()
                (entry / 'SHA256SUMS').write_text('fixture')
                (entry / 'metadata.env').write_text('policy_version=4\n')
            for name in names:
                write_set(name)
            def command(args, **kwargs):
                output = ('Result=success\nActiveState=inactive\nLoadState=loaded\nExecMainExitTimestamp=fixture\n'
                          if args[0] == 'systemctl' else '{"Type":"json-file","Config":{"max-size":"10m","max-file":"3"}}')
                return SimpleNamespace(returncode=0, stdout=output)
            with mock.patch.object(health, 'ROOTS', {'trada': root}), \
                    mock.patch.object(health.subprocess, 'run', side_effect=command), \
                    mock.patch.object(health.shutil, 'disk_usage', return_value=SimpleNamespace(free=20*health.GIB, total=60*health.GIB)):
                allowed = health.inspect(now)
                self.assertEqual(allowed['status'], 'ok', allowed['issues'])
                self.assertEqual(allowed['daily']['trada']['set_count'], 8)
                self.assertEqual(allowed['daily']['trada']['revision_set_count'], 1)
                write_set('daily-20261027-v4')
                backlog = health.inspect(now)
                self.assertIn('trada:retention-backlog', backlog['issues'])
                self.assertEqual(backlog['daily']['trada']['set_count'], 9)

    def test_v4_is_not_accepted_for_other_projects(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261025-v4').mkdir()
            with self.assertRaises(ValueError):
                health.daily_dates(root, project='cogentia')

    def test_v4_marker_requires_matching_policy_and_plain_metadata(self):
        today = dt.date(2026, 11, 3)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'daily-20261103-v4'
            root.mkdir()
            (root / 'SHA256SUMS').write_text('fixture')
            metadata = root / 'metadata.env'
            metadata.write_text('policy_version=4\n')
            self.assertTrue(health.published_today('trada', {today: root}, today))
            metadata.write_text('policy_version=3\n')
            self.assertFalse(health.published_today('trada', {today: root}, today))
            metadata.unlink()
            outside = root.parent / 'outside'
            outside.write_text('policy_version=4\n')
            metadata.symlink_to(outside)
            self.assertFalse(health.published_today('trada', {today: root}, today))

    def test_project_cli_with_real_parser_and_synthetic_roots(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261103-v4').mkdir()
            (root / 'daily-20261103-v4-r2').mkdir()
            script = Path(health.__file__).resolve()
            wrapper = root / 'cli.py'
            wrapper.write_text(
                "import importlib.util, pathlib, types, sys\n"
                f"spec=importlib.util.spec_from_file_location('health', {str(script)!r})\n"
                "m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\n"
                f"m.ROOTS={{'trada': pathlib.Path({str(root)!r})}}\n"
                "m.shutil.disk_usage=lambda _:types.SimpleNamespace(free=9*m.GIB)\n"
                "raise SystemExit(m.main())\n")
            result = subprocess.run([sys.executable, '-B', str(wrapper), '--preflight', '--project', 'trada'],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(json.loads(result.stdout)['preflight'], 'pass')
            rejected = subprocess.run([sys.executable, '-B', str(wrapper), '--project', 'trada'],
                                      capture_output=True, text=True)
            self.assertEqual(rejected.returncode, 2)

    def test_capacity_preserves_reserve_and_new_stage(self):
        self.assertFalse(health.capacity(9 * health.GIB - 1, 1)['safe_to_start'])
        self.assertTrue(health.capacity(9 * health.GIB, 1)['safe_to_start'])
        self.assertFalse(health.capacity(13 * health.GIB, 4 * health.GIB)['safe_to_start'])

    def test_calendar_deadline_and_month_boundary(self):
        before = dt.datetime(2026, 10, 1, 5, 59, tzinfo=ZoneInfo('Asia/Shanghai'))
        after = before.replace(hour=6)
        self.assertEqual(health.required_dates(before)[0], dt.date(2026, 9, 30))
        self.assertEqual(health.required_dates(after)[-1], dt.date(2026, 9, 25))

    def test_symlink_and_invalid_date_fail_closed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'daily-20261006').symlink_to(root, target_is_directory=True)
            with self.assertRaises(ValueError):
                health.daily_dates(root)

            (root / 'daily-20261006').unlink()
            (root / 'daily-20260230').mkdir()
            with self.assertRaises(ValueError):
                health.daily_dates(root)

    def test_missing_day_and_logging_drift_are_visible_without_deletion(self):
        now = dt.datetime(2026, 10, 6, 12, tzinfo=ZoneInfo('Asia/Shanghai'))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            dates = health.required_dates(now)
            for date in dates:
                if date == dates[2]:
                    continue
                directory = root / date.strftime('daily-%Y%m%d')
                directory.mkdir()
                (directory / 'SHA256SUMS').write_text('fixture')
            before = sorted(root.iterdir())
            def command(args, **kwargs):
                output = 'Result=success\nActiveState=inactive\n' if args[0] == 'systemctl' else '{"Type":"json-file","Config":{}}'
                return SimpleNamespace(returncode=0, stdout=output)
            with mock.patch.object(health, 'ROOTS', {'cogentia': root}), mock.patch.object(health.subprocess, 'run', side_effect=command), mock.patch.object(health.shutil, 'disk_usage', return_value=SimpleNamespace(free=20*health.GIB, total=60*health.GIB)):
                result = health.inspect(now)
            self.assertIn('cogentia:missing-dates', result['issues'])
            self.assertIn('stoka-postgres-1:logging-limit-drift', result['issues'])
            self.assertEqual(result['status'], 'attention')
            self.assertEqual(sorted(root.iterdir()), before)


if __name__ == '__main__':
    unittest.main()
