import datetime as dt
import importlib.util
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
                        policy='3', stage=False):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for date in dates:
                directory = root / date.strftime('daily-%Y%m%d')
                directory.mkdir()
                if date != incomplete:
                    (directory / 'SHA256SUMS').write_text('fixture-checksum')
                if name == 'trada':
                    (directory / 'metadata.env').write_text('policy_version=' + policy + '\n')
            if stage:
                (root / '.stage-unpublished').mkdir()
            before = sorted(root.iterdir())

            def command(args, **kwargs):
                output = ('Result=success\nActiveState=activating\n' if args[0] == 'systemctl'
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
        self.assertEqual(trada['daily']['trada']['missing_dates'], ['2026-10-01'])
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
