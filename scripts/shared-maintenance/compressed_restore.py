#!/usr/bin/env python3
"""Opt-in gzip copies of one self-contained Trada artifact directory.

Never replaces/deletes original backups or changes retention. This is not a
deduplication repository or proof that external business dependencies are present.
"""
import argparse
from contextlib import contextmanager
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

CHUNK = 1024 * 1024
LIMIT = 512 * CHUNK
RESERVE = 9 * 1024 ** 3
INDEX = 'compressed-index.json'
VERIFIER = Path(__file__).with_name('verify-backup-manifest.mjs')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def directory(value):
    path = Path(value).absolute()
    info = path.lstat()
    require(path == path.resolve() and stat.S_ISDIR(info.st_mode), 'unsafe directory')
    require(info.st_uid == os.geteuid() and not info.st_mode & 0o077,
            'directory must be private and owned by caller')
    return path


def filename(value):
    require(isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,199}', value),
            'unsafe filename')
    return value


@contextmanager
def private_read(path):
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
            and before.st_uid == os.geteuid() and not before.st_mode & 0o077,
            'expected private owned regular single-link file')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as stream:
        opened = os.fstat(stream.fileno())
        require((before.st_dev, before.st_ino) == (opened.st_dev, opened.st_ino), 'file changed')
        yield stream
        after = path.lstat()
        current = os.fstat(stream.fileno())
        fields = lambda x: (x.st_dev, x.st_ino, x.st_size, x.st_mtime_ns, x.st_ctime_ns, x.st_nlink)
        require(fields(before) == fields(after) == fields(current), 'file changed')


def digest(path):
    result = hashlib.sha256()
    size = 0
    with private_read(path) as stream:
        for block in iter(lambda: stream.read(CHUNK), b''):
            result.update(block)
            size += len(block)
    return size, result.hexdigest()


def read_json(path, maximum=CHUNK):
    with private_read(path) as stream:
        raw = stream.read(maximum + 1)
    require(len(raw) <= maximum, 'metadata exceeds limit')
    return json.loads(raw)


def verify(source):
    manifest = read_json(source / 'backup-manifest.json')
    # Richer is an external recovery dependency; do not silently archive its
    # pointer as if it were the complete referenced database/attachment set.
    require('richer' not in manifest.get('artifacts', {}), 'external Richer dependency requires separate closure plan')
    result = subprocess.run(['node', str(VERIFIER), 'trada', str(source)],
                            capture_output=True, timeout=300)
    require(result.returncode == 0, 'existing backup verifier rejected artifact directory')


@contextmanager
def locked(path):
    # Production default is the lock used by shared backup/retention/install.
    descriptor = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(descriptor)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and info.st_nlink == 1 and not info.st_mode & 0o077, 'unsafe lock')
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(descriptor)


def stage_for(destination, needed, reserve):
    destination = Path(destination).absolute()
    parent = directory(destination.parent)
    require(not os.path.lexists(destination), 'destination already exists')
    require(shutil.disk_usage(parent).free >= reserve + needed, 'insufficient disk headroom')
    return destination, Path(tempfile.mkdtemp(prefix='.compressed-stage-', dir=parent))


def publish(stage, destination):
    require(not os.path.lexists(destination), 'destination already exists')
    os.rename(stage, destination)
    descriptor = os.open(destination.parent, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def create(source, destination, maximum=LIMIT, reserve=RESERVE):
    source = directory(source)
    verify(source)
    originals = sorted(source.iterdir())
    require(1 <= len(originals) <= 1000, 'invalid file count')
    identities = {filename(p.name): digest(p) for p in originals}
    total = sum(size for size, _ in identities.values())
    require(0 < total <= maximum, 'source exceeds byte limit')
    target = Path(destination).absolute()
    require(not target.is_relative_to(source), 'destination must be outside source')
    # Incompressible gzip overhead and small metadata; no assumed savings.
    target, stage = stage_for(target, total + total // 100 + 2 * CHUNK, reserve)
    entries = []
    for number, (name, (size, sha)) in enumerate(identities.items()):
        compressed = f'{number:04d}.gz'
        with private_read(source / name) as original:
            with (stage / compressed).open('xb') as output:
                os.chmod(stage / compressed, 0o600)
                with gzip.GzipFile(fileobj=output, mode='wb', filename='', mtime=0) as encoder:
                    copied, copied_sha = 0, hashlib.sha256()
                    for block in iter(lambda: original.read(CHUNK), b''):
                        copied += len(block)
                        require(copied <= size, 'source grew during compression')
                        copied_sha.update(block)
                        encoder.write(block)
                    require((copied, copied_sha.hexdigest()) == (size, sha), 'source changed during compression')
                output.flush()
                os.fsync(output.fileno())
        require(digest(source / name) == (size, sha), 'source changed during compression')
        compressed_size, compressed_sha = digest(stage / compressed)
        entries.append(dict(name=name, size=size, sha256=sha, compressed=compressed,
                            compressedSize=compressed_size, compressedSha256=compressed_sha))
    require(sorted(p.name for p in source.iterdir()) == list(identities), 'source directory changed')
    index = dict(version=1, kind='trada-artifact-copy', identity=source.name, files=entries)
    with (stage / INDEX).open('x') as output:
        os.chmod(stage / INDEX, 0o600)
        json.dump(index, output, sort_keys=True)
        output.flush()
        os.fsync(output.fileno())
    index_sha = digest(stage / INDEX)[1]
    publish(stage, target)
    return dict(indexSha256=index_sha, originalBytes=total,
                archiveBytes=sum(e['compressedSize'] for e in entries) + (target / INDEX).stat().st_size,
                originalsPreserved=True)


def restore(archive, destination, expected_index_sha, maximum=LIMIT, reserve=RESERVE):
    archive = directory(archive)
    require(re.fullmatch(r'[a-f0-9]{64}', expected_index_sha or ''), 'trusted index SHA256 required')
    require(digest(archive / INDEX)[1] == expected_index_sha, 'index checksum mismatch')
    index = read_json(archive / INDEX)
    require(index.get('version') == 1 and index.get('kind') == 'trada-artifact-copy', 'unsupported index')
    target = Path(destination).absolute()
    require(filename(index.get('identity')) == target.name, 'restore directory identity mismatch')
    require(not target.is_relative_to(archive), 'destination must be outside archive')
    entries = index.get('files')
    require(isinstance(entries, list) and 1 <= len(entries) <= 1000, 'invalid file count')
    names, compressed_names, total = set(), set(), 0
    for entry in entries:
        name, compressed = filename(entry.get('name')), filename(entry.get('compressed'))
        require(name not in names and compressed not in compressed_names and compressed != INDEX, 'duplicate filename')
        names.add(name); compressed_names.add(compressed)
        size = entry.get('size')
        require(type(size) is int and size >= 0 and type(entry.get('compressedSize')) is int
                and 0 < entry['compressedSize'] <= maximum + 2 * CHUNK, 'invalid artifact size')
        require(re.fullmatch(r'[a-f0-9]{64}', entry.get('sha256', ''))
                and re.fullmatch(r'[a-f0-9]{64}', entry.get('compressedSha256', '')), 'invalid checksum')
        total += size
    require(0 < total <= maximum, 'restore exceeds byte limit')
    require(sum(entry['compressedSize'] for entry in entries) <= maximum + 2 * CHUNK,
            'compressed input exceeds byte limit')
    require(set(p.name for p in archive.iterdir()) == compressed_names | {INDEX}, 'unexpected archive files')
    target, stage = stage_for(target, total, reserve)
    restored = stage / target.name
    restored.mkdir(mode=0o700)
    for entry in entries:
        compressed = archive / entry['compressed']
        require(digest(compressed) == (entry['compressedSize'], entry['compressedSha256']), 'compressed checksum mismatch')
        sha, size = hashlib.sha256(), 0
        with private_read(compressed) as original, gzip.GzipFile(fileobj=original, mode='rb') as decoder:
            with (restored / entry['name']).open('xb') as output:
                os.chmod(restored / entry['name'], 0o600)
                while True:
                    block = decoder.read(min(CHUNK, entry['size'] - size + 1))
                    if not block:
                        break
                    size += len(block)
                    require(size <= entry['size'], 'decompressed size exceeds declared limit')
                    sha.update(block)
                    output.write(block)
                output.flush()
                os.fsync(output.fileno())
        require(size == entry['size'] and sha.hexdigest() == entry['sha256'], 'restored checksum mismatch')
    verify(restored)
    publish(restored, target)
    stage.rmdir()  # Only our now-empty staging wrapper, never an original backup.
    return dict(restoredBytes=total, verified=True, originalsPreserved=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['create', 'restore'])
    parser.add_argument('source')
    parser.add_argument('destination')
    parser.add_argument('--apply', action='store_true', help='explicitly enable new output writes')
    parser.add_argument('--index-sha256')
    parser.add_argument('--max-bytes', type=int, default=LIMIT)
    parser.add_argument('--reserve-bytes', type=int, default=RESERVE)
    parser.add_argument('--lock-file', default='/run/lock/shared-project-backup.lock')
    args = parser.parse_args()
    require(args.apply, 'writes require --apply; originals always retained')
    require(0 < args.max_bytes <= LIMIT and args.reserve_bytes >= RESERVE,
            'CLI requires at most 512MiB per copy and at least 9GiB free reserve')
    os.umask(0o077)
    with locked(args.lock_file):
        if args.operation == 'create':
            result = create(args.source, args.destination, args.max_bytes, args.reserve_bytes)
        else:
            result = restore(args.source, args.destination, args.index_sha256, args.max_bytes, args.reserve_bytes)
    print(json.dumps(result))


if __name__ == '__main__':
    main()
