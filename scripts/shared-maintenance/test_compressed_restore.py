"""Synthetic-only proof: gzip materialization preserves existing manifest checks.

This is not a production archive writer or permission to replace backup files.
"""
import gzip
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest


def sha(data):
    return hashlib.sha256(data).hexdigest()


class CompressedRestoreTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='synthetic-backup-restore-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.identity = '0123456789ab-20261008T000000Z-1'
        self.source = self.root / 'source' / self.identity
        self.source.mkdir(parents=True, mode=0o700)
        database = self.source / 'formdesk.sqlite'
        with closing(sqlite3.connect(database)) as connection:
            connection.execute('CREATE TABLE users (id INTEGER PRIMARY KEY, label TEXT NOT NULL)')
            connection.executemany('INSERT INTO users VALUES (?, ?)',
                                   [(i, 'synthetic-user-' + str(i)) for i in range(100)])
            connection.commit()
        database.chmod(0o600)
        artifact = {
            'databaseIdentity': 'formdesk', 'format': 'sqlite3', 'quickCheck': 'ok',
            'schemaIdentity': 'users', 'source': 'formdesk-sqlite',
            'filename': database.name, 'sizeBytes': database.stat().st_size,
            'sha256': sha(database.read_bytes()),
        }
        manifest = self.source / 'backup-manifest.json'
        manifest.write_text(json.dumps({'schemaVersion': 2,
                                       'operation': 'app-deploy:' + self.identity,
                                       'artifacts': {'formdesk': artifact}}))
        manifest.chmod(0o600)
        self.originals = {p.name: p.read_bytes() for p in self.source.iterdir()}
        self.archive = self.root / 'archive'
        self.archive.mkdir(mode=0o700)
        self.archive_hashes = {}
        for name, data in self.originals.items():
            compressed = gzip.compress(data, mtime=0)
            target = self.archive / (name + '.gz')
            target.write_bytes(compressed)
            target.chmod(0o600)
            self.archive_hashes[name] = sha(compressed)

    def materialize(self):
        target = self.root / 'materialized' / self.identity
        target.mkdir(parents=True, mode=0o700)
        for name, original in self.originals.items():
            compressed = (self.archive / (name + '.gz')).read_bytes()
            if sha(compressed) != self.archive_hashes[name]:
                raise ValueError('compressed artifact checksum mismatch')
            data = gzip.decompress(compressed)
            if len(data) != len(original) or sha(data) != sha(original):
                raise ValueError('materialized artifact checksum mismatch')
            descriptor = os.open(target / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'wb') as file:
                file.write(data)
        return target

    def verify(self, target):
        return subprocess.run(['node', str(Path(__file__).with_name('verify-backup-manifest.mjs')),
                               'trada', str(target)], capture_output=True, text=True)

    def test_materialized_sqlite_and_manifest_pass_original_verifier(self):
        restored = self.materialize()
        self.assertEqual(self.verify(restored).returncode, 0)
        with closing(sqlite3.connect((restored / 'formdesk.sqlite').as_uri() + '?mode=ro', uri=True)) as connection:
            self.assertEqual(connection.execute('PRAGMA quick_check').fetchone(), ('ok',))
            self.assertEqual(connection.execute('SELECT count(*) FROM users').fetchone(), (100,))
        for name, original in self.originals.items():
            path = restored / name
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(path.stat().st_nlink, 1)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertNotEqual(path.stat().st_ino, (self.source / name).stat().st_ino)
            self.assertEqual((self.source / name).read_bytes(), original)

    def test_corrupted_archive_is_rejected_without_touching_originals(self):
        artifact = self.archive / 'formdesk.sqlite.gz'
        artifact.write_bytes(artifact.read_bytes()[:-1] + b'X')
        with self.assertRaisesRegex(ValueError, 'compressed artifact checksum'):
            self.materialize()
        for name, original in self.originals.items():
            self.assertEqual((self.source / name).read_bytes(), original)

    def test_original_verifier_still_rejects_tampering_and_hardlinks(self):
        restored = self.materialize()
        database = restored / 'formdesk.sqlite'
        os.link(database, self.root / 'second-link.sqlite')
        linked = self.verify(restored)
        self.assertNotEqual(linked.returncode, 0)
        self.assertIn('single-link', linked.stderr)
        (self.root / 'second-link.sqlite').unlink()
        database.write_bytes(database.read_bytes() + b'tampered')
        changed = self.verify(restored)
        self.assertNotEqual(changed.returncode, 0)
        self.assertIn('size mismatch', changed.stderr)


if __name__ == '__main__':
    unittest.main()
