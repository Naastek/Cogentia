from pathlib import Path
import subprocess
import unittest


class DrillSelectionTest(unittest.TestCase):
    def plan(self, project):
        return subprocess.run(['bash', str(Path(__file__).with_name('restore-drill.sh')), '--plan', project],
                              text=True, capture_output=True)

    def test_all_and_single_project_are_not_displaced_by_backup_roots(self):
        self.assertEqual(self.plan('all').stdout.splitlines(), ['cogentia', 'stoka', 'richer'])
        self.assertEqual(self.plan('stoka').stdout.splitlines(), ['stoka'])

    def test_unknown_project_fails_before_side_effects(self):
        self.assertNotEqual(self.plan('production').returncode, 0)


if __name__ == '__main__':
    unittest.main()
