"""Synthetic artifacts only; no production data or files are used."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from unittest import mock

import compressed_restore as adapter


class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='synthetic-gzip-adapter-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.identity = '0123456789ab-20261008T000000Z-1'
        self.source = self.root / self.identity
        self.source.mkdir(mode=0o700)
        database = self.source / 'formdesk.sqlite'
        with closing(sqlite3.connect(database)) as connection:
            connection.execute('CREATE TABLE users (id INTEGER PRIMARY KEY, label TEXT)')
            connection.executemany('INSERT INTO users VALUES (?, ?)', [(i, 'synthetic') for i in range(100)])
            connection.commit()
        database.chmod(0o600)
        size, sha = adapter.digest(database)
        manifest = {'schemaVersion': 2, 'operation': 'app-deploy:' + self.identity,
                    'artifacts': {'formdesk': {'databaseIdentity': 'formdesk', 'format': 'sqlite3',
                        'quickCheck': 'ok', 'schemaIdentity': 'users', 'source': 'formdesk-sqlite',
                        'filename': 'formdesk.sqlite', 'sizeBytes': size, 'sha256': sha}}}
        (self.source / 'backup-manifest.json').write_text(json.dumps(manifest))
        (self.source / 'backup-manifest.json').chmod(0o600)
        self.originals = {p.name: p.read_bytes() for p in self.source.iterdir()}
        self.archive = self.root / 'archive'
        self.out = self.root / 'restored'
        self.out.mkdir(mode=0o700)
        self.target = self.out / self.identity

    def tearDown(self):
        for name, data in self.originals.items():
            self.assertEqual((self.source / name).read_bytes(), data)

    def archive_copy(self):
        return adapter.create(self.source, self.archive, reserve=0)

    def restore_copy(self, sha):
        return adapter.restore(self.archive, self.target, sha, reserve=0)

    def replace_index(self, change):
        path = self.archive / adapter.INDEX
        index = json.loads(path.read_text())
        change(index)
        path.write_text(json.dumps(index))
        return adapter.digest(path)[1]

    def test_full_restore_preserves_bytes_permissions_and_sqlite(self):
        result = self.archive_copy()
        restored = self.restore_copy(result['indexSha256'])
        self.assertTrue(restored['verified'])
        for name, data in self.originals.items():
            p = self.target / name
            self.assertEqual(p.read_bytes(), data)
            self.assertEqual(p.stat().st_mode & 0o777, 0o600)
            self.assertEqual(p.stat().st_nlink, 1)
            self.assertNotEqual(p.stat().st_ino, (self.source / name).stat().st_ino)
        with closing(sqlite3.connect((self.target / 'formdesk.sqlite').as_uri() + '?mode=ro', uri=True)) as connection:
            self.assertEqual(connection.execute('PRAGMA quick_check').fetchone(), ('ok',))
            self.assertEqual(connection.execute('SELECT count(*) FROM users').fetchone(), (100,))

    def test_wrong_index_hash_and_corrupted_gzip_are_rejected(self):
        result = self.archive_copy()
        with self.assertRaisesRegex(ValueError, 'index checksum'):
            self.restore_copy('0' * 64)
        p = self.archive / '0000.gz'
        p.write_bytes(p.read_bytes()[:-1] + b'X')
        with self.assertRaisesRegex(ValueError, 'compressed checksum'):
            self.restore_copy(result['indexSha256'])
        self.assertFalse(self.target.exists())

    def test_unsafe_or_duplicate_paths_are_rejected(self):
        self.archive_copy()
        original = (self.archive / adapter.INDEX).read_bytes()
        for name in ('../escape', '/tmp/escape', '.', 'formdesk.sqlite/child'):
            with self.subTest(name=name):
                (self.archive / adapter.INDEX).write_bytes(original)
                sha = self.replace_index(lambda index: index['files'][0].update(name=name))
                with self.assertRaisesRegex(ValueError, 'unsafe filename'):
                    self.restore_copy(sha)
        (self.archive / adapter.INDEX).write_bytes(original)
        sha = self.replace_index(lambda index: index['files'].append(index['files'][0]))
        with self.assertRaisesRegex(ValueError, 'duplicate filename'):
            self.restore_copy(sha)

    def test_size_limit_stops_a_valid_gzip_bomb(self):
        self.archive_copy()
        data = gzip.compress(b'x' * (3 * adapter.CHUNK), mtime=0)
        (self.archive / '0000.gz').write_bytes(data)
        sha = self.replace_index(lambda index: index['files'][0].update(
            size=1, compressedSize=len(data), compressedSha256=hashlib.sha256(data).hexdigest()))
        with self.assertRaisesRegex(ValueError, 'decompressed size'):
            self.restore_copy(sha)
        self.assertFalse(self.target.exists())

    def test_existing_destination_is_never_overwritten(self):
        result = self.archive_copy()
        self.target.mkdir(mode=0o700)
        (self.target / 'sentinel').write_text('preserve')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.restore_copy(result['indexSha256'])
        self.assertEqual((self.target / 'sentinel').read_text(), 'preserve')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.archive_copy()

    def test_symlink_hardlink_and_non_private_source_are_rejected(self):
        extra = self.source / 'unsafe'
        extra.symlink_to(self.source / 'formdesk.sqlite')
        with self.assertRaisesRegex(ValueError, 'single-link'):
            self.archive_copy()
        extra.unlink()
        os.link(self.source / 'formdesk.sqlite', extra)
        with self.assertRaisesRegex(ValueError, 'verifier rejected'):
            self.archive_copy()
        extra.unlink()
        (self.source / 'formdesk.sqlite').chmod(0o644)
        with self.assertRaisesRegex(ValueError, 'verifier rejected'):
            self.archive_copy()
        (self.source / 'formdesk.sqlite').chmod(0o600)

    def test_corrupt_restored_manifest_is_rejected_by_existing_verifier(self):
        self.archive_copy()
        path = self.archive / '0000.gz'
        payload = b'{"schemaVersion":0}'
        compressed = gzip.compress(payload, mtime=0)
        path.write_bytes(compressed)
        sha = self.replace_index(lambda index: index['files'][0].update(
            size=len(payload), sha256=hashlib.sha256(payload).hexdigest(),
            compressedSize=len(compressed), compressedSha256=hashlib.sha256(compressed).hexdigest()))
        with self.assertRaisesRegex(ValueError, 'verifier rejected'):
            self.restore_copy(sha)
        self.assertFalse(self.target.exists())

    def test_no_write_when_capacity_is_insufficient(self):
        with mock.patch.object(adapter.shutil, 'disk_usage', return_value=type('Disk', (), {'free': 0})()):
            with self.assertRaisesRegex(ValueError, 'disk headroom'):
                self.archive_copy()
        self.assertFalse(self.archive.exists())
        self.assertFalse(list(self.root.glob('.compressed-stage-*')))

    def test_source_mutation_never_publishes_archive(self):
        real_digest = adapter.digest
        def changed(path):
            result = real_digest(path)
            if path.name == 'formdesk.sqlite':
                return result[0], '0' * 64
            return result
        with mock.patch.object(adapter, 'digest', side_effect=changed):
            with self.assertRaisesRegex(ValueError, 'source changed'):
                self.archive_copy()
        self.assertFalse(self.archive.exists())

    def test_shared_lock_is_exclusive(self):
        lock = self.root / 'lock'
        with adapter.locked(lock):
            with self.assertRaises(BlockingIOError):
                with adapter.locked(lock):
                    self.fail('concurrent lock acquired')

    def test_external_richer_dependency_is_not_silently_archived(self):
        manifest = self.source / 'backup-manifest.json'
        old = manifest.read_bytes()
        obj = json.loads(old)
        obj['artifacts']['richer'] = {}
        manifest.write_text(json.dumps(obj))
        try:
            with self.assertRaisesRegex(ValueError, 'external Richer'):
                self.archive_copy()
        finally:
            manifest.write_bytes(old)

    def test_cli_defaults_to_no_writes(self):
        result = subprocess.run(['python3', '-B', str(Path(adapter.__file__)), 'create',
                                 str(self.source), str(self.archive)], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'writes require --apply', result.stderr)
        self.assertFalse(self.archive.exists())


if __name__ == '__main__':
    unittest.main()
