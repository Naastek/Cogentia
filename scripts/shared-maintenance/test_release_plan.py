import importlib.util,pathlib,unittest
p=pathlib.Path(__file__).with_name('cogentia-release-retention-plan.py');spec=importlib.util.spec_from_file_location('planner',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class PolicyTests(unittest.TestCase):
 def items(self):return [dict(id=str(i),valid=True,special=False,shas=[str(i)]) for i in range(6,0,-1)]
 def test_latest_four(self):self.assertEqual([x['id'] for x in m.select(self.items(),set(),{})],['2','1'])
 def test_current_previous(self):self.assertEqual([x['id'] for x in m.select(self.items(),{'2'}, {})],['1'])
 def test_pin(self):self.assertEqual([x['id'] for x in m.select(self.items(),set(),{'1':'audit'})],['2'])
 def test_special(self):
  a=self.items();a[-1]['special']=True;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['2'])
 def test_invalid_never_deleted(self):
  a=self.items();a[-1]['valid']=False;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['2'])
 def test_invalid_recent_does_not_displace_valid_recovery_point(self):
  a=self.items();a[0]['valid']=False;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['1'])
 def test_insufficient_recovery_points(self):
  with self.assertRaises(RuntimeError):m.select(self.items()[:3],set(),{})


import contextlib
import hashlib
import io
import json
import tempfile
from unittest import mock


class ArchiveScanTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name).resolve() / '.cogentia-releases' / 'cogentia-staging'
        self.root.mkdir(parents=True)
        self.dumps = []
        for number in range(1, 7):
            sha = f'{number:040x}'
            folder = self.root / f'{1790000000000 + number}-{sha[:12]}'
            backup = folder / 'backup'
            backup.mkdir(parents=True)
            dump = backup / f'cogentia-20261103-{number:06d}.dump'
            dump.write_bytes(b'PGDMPfixture-' + bytes([number]))
            record = {'format': 1, 'status': 'runtime-verified', 'targetSha': sha,
                      'backup': {'path': str(dump), 'sha256': hashlib.sha256(dump.read_bytes()).hexdigest()},
                      'expected': {key: {'sha': sha} for key in ('frontend', 'backend')},
                      'previous': {key: {'sha': sha} for key in ('frontend', 'backend')}}
            (folder / 'release.json').write_text(json.dumps(record))
            self.dumps.append(dump)
        (self.root / 'latest.json').write_text(json.dumps(record))

    def sidecars(self, dump):
        digest = hashlib.sha256(dump.read_bytes()).hexdigest()
        record = json.loads((dump.parent.parent / 'release.json').read_text())
        pathlib.Path(str(dump) + '.sha256').write_text(f'{digest}  {dump.name}\n')
        metadata = {'format': 1, 'file': dump.name, 'purpose': 'release', 'release': True,
                    'releaseSha': record['targetSha'], 'sha256': digest, 'bytes': dump.stat().st_size,
                    'createdAt': '2026-11-03T00:00:00.000Z',
                    'postgres': {'version': '17.6', 'user': 'fixture', 'database': 'fixture'},
                    'pgRestoreList': 'passed'}
        pathlib.Path(str(dump) + '.manifest.json').write_text(json.dumps(metadata))
        return metadata

    def plan(self):
        result = io.StringIO()
        with mock.patch.object(m, 'ROOT', self.root), \
                mock.patch.object(m.subprocess, 'run') as restore, contextlib.redirect_stdout(result):
            m.main()
        self.assertGreaterEqual(restore.call_count, 4)
        return result.getvalue().splitlines()

    def test_legacy_dump_only_still_plans(self):
        self.assertEqual(set(self.plan()), {str(x) for x in self.dumps[:2]})

    def test_new_sidecars_are_verified_and_not_returned_for_deletion(self):
        for dump in self.dumps:
            self.sidecars(dump)
        before = {p: p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.assertEqual(set(self.plan()), {str(x) for x in self.dumps[:2]})
        self.assertEqual(before, {p: p.read_bytes() for p in self.root.rglob('*') if p.is_file()})

    def test_repeated_plan_accepts_matching_sidecars_after_retired_dump_is_gone(self):
        for dump in self.dumps:
            self.sidecars(dump)
        self.dumps[0].unlink()  # synthetic previous apply; all integrity evidence remains
        self.assertEqual(self.plan(), [str(self.dumps[1])])
        self.dumps[1].unlink()
        self.assertEqual(self.plan(), [])

    def test_missing_latest_archive_cannot_be_hidden_by_matching_sidecars(self):
        self.sidecars(self.dumps[-1])
        self.dumps[-1].unlink()
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_missing_one_of_latest_four_archives_is_not_replaced_by_older_backup(self):
        self.sidecars(self.dumps[2])
        self.dumps[2].unlink()
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_missing_pinned_archive_is_not_retired_evidence(self):
        dump = self.dumps[0]
        self.sidecars(dump)
        (self.root / 'retention-pins.json').write_text(json.dumps({dump.parent.parent.name: 'audit'}))
        dump.unlink()
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_missing_previous_component_archive_is_not_retired_evidence(self):
        dump = self.dumps[0]
        self.sidecars(dump)
        latest = json.loads((self.root / 'latest.json').read_text())
        latest['previous']['backend']['sha'] = f'{1:040x}'
        (self.root / 'latest.json').write_text(json.dumps(latest))
        dump.unlink()
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_missing_bootstrap_or_recovery_archive_is_not_retired_evidence(self):
        dump = self.dumps[0]
        self.sidecars(dump)
        dump.unlink()
        record_path = dump.parent.parent / 'release.json'
        record = json.loads(record_path.read_text())
        for field, value in [('bootstrap', True), ('recoveryOf', {'targetSha': 'f' * 40})]:
            with self.subTest(field=field):
                record_path.write_text(json.dumps({**record, field: value}))
                with self.assertRaises(RuntimeError):
                    self.plan()

    def test_only_one_sidecar_is_never_treated_as_legacy(self):
        self.sidecars(self.dumps[0])
        pathlib.Path(str(self.dumps[0]) + '.sha256').unlink()
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_wrong_checksum_and_record_hash_are_rejected(self):
        for target in ('checksum', 'record'):
            with self.subTest(target=target):
                dump = self.dumps[0]
                self.sidecars(dump)
                record_path = dump.parent.parent / 'release.json'
                record = json.loads(record_path.read_text())
                if target == 'checksum':
                    pathlib.Path(str(dump) + '.sha256').write_text('0' * 64 + '  ' + dump.name + '\n')
                else:
                    changed = dict(record, backup={**record['backup'], 'sha256': '0' * 64})
                    record_path.write_text(json.dumps(changed))
                with self.assertRaises(RuntimeError):
                    self.plan()
                record_path.write_text(json.dumps(record))

    def test_manifest_fields_bind_archive_and_release_record(self):
        changes = {'file': 'different.dump', 'sha256': '0' * 64, 'bytes': 1,
                   'format': 2, 'createdAt': 'invalid', 'postgres': {}, 'pgRestoreList': 'failed',
                   'purpose': 'ordinary', 'release': False, 'releaseSha': 'f' * 40}
        for field, value in changes.items():
            with self.subTest(field=field):
                metadata = self.sidecars(self.dumps[0])
                metadata[field] = value
                pathlib.Path(str(self.dumps[0]) + '.manifest.json').write_text(json.dumps(metadata))
                with self.assertRaises(RuntimeError):
                    self.plan()

    def test_retired_evidence_must_still_match_its_release_record(self):
        dump = self.dumps[0]
        metadata = self.sidecars(dump)
        dump.unlink()
        metadata['sha256'] = '0' * 64
        pathlib.Path(str(dump) + '.manifest.json').write_text(json.dumps(metadata))
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_unknown_files_and_symbolic_sidecars_fail_closed(self):
        dump = self.dumps[0]
        unknown = dump.parent / 'notes.json'
        unknown.write_text('{}')
        with self.assertRaises(RuntimeError):
            self.plan()
        unknown.unlink()
        self.sidecars(dump)
        sidecar = pathlib.Path(str(dump) + '.sha256')
        contents = sidecar.read_bytes()
        sidecar.unlink()
        outside = self.root / 'outside.sha256'
        outside.write_bytes(contents)
        sidecar.symlink_to(outside)
        with self.assertRaises(RuntimeError):
            self.plan()

    def test_official_integrity_writer_output_is_accepted(self):
        # Invoke the actual writer, not a duplicated schema fixture.
        import subprocess
        writer = pathlib.Path(__file__).resolve().parents[1] / 'backup-integrity.mjs'
        subprocess.run(['node', str(writer), 'write', str(self.dumps[0]), '17.6', 'fixture', 'fixture'],
                       check=True, capture_output=True)
        self.assertEqual(set(self.plan()), {str(x) for x in self.dumps[:2]})

if __name__ == '__main__':
    unittest.main()
