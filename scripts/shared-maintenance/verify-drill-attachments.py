#!/usr/bin/env python3
"""Same-host SQLite restore and streamed attachment checks. Outputs counts only."""
import argparse
import subprocess
import re
import datetime
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3
import tarfile
from zoneinfo import ZoneInfo


def archive(path):
    result = {}
    with tarfile.open(path, 'r|*') as tar:
        for entry in tar:
            name = str(PurePosixPath(entry.name))
            if entry.name.startswith('/') or '..' in PurePosixPath(entry.name).parts or entry.issym() or entry.islnk():
                raise ValueError('unsafe archive member')
            if entry.isfile():
                if name in result:
                    raise ValueError('duplicate archive member')
                digest = hashlib.sha256()
                with tar.extractfile(entry) as file:
                    for block in iter(lambda: file.read(1024 * 1024), b''):
                        digest.update(block)
                result[name] = {'size': entry.size, 'sha256': digest.hexdigest()}
    return result


def reference_name(value, prefix):
    if value.startswith(prefix + '/'):
        return value[len(prefix) + 1:]
    if value.startswith('/') or '..' in PurePosixPath(value).parts:
        return None
    return str(PurePosixPath(value))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--richer-container')
    args = parser.parse_args()
    if args.richer_container and not re.fullmatch(r'cogentia-restore-drill-[0-9]{8}T[0-9]{6}Z-richer', args.richer_container):
        raise SystemExit('only an isolated Richer drill container is permitted')
    os.umask(0o077)
    if os.geteuid() != 0 or shutil.disk_usage('/var/backups').free < 10 * 1024**3:
        raise SystemExit('root and 10GiB free required')
    day = datetime.datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y%m%d')
    root = Path('/var/backups/trada/daily') / ('daily-' + day)
    destination = Path('/var/lib/shared-maintenance') / ('sqlite-restore-drill-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    destination.mkdir(mode=0o700)
    result = {'sqlite': {}, 'attachments': {}, 'scope': 'offline database reads and file references; no application login'}
    databases = {}
    for name in ('passauth', 'formdesk', 'seal', 'expenses', 'calculator', 'folio', 'label'):
        source = root / (name + '.sqlite')
        target = destination / source.name
        shutil.copyfile(source, target)
        db = sqlite3.connect(target.as_uri() + '?mode=ro&immutable=1', uri=True)
        databases[name] = db
        quick = db.execute('pragma quick_check').fetchall() == [('ok',)]
        foreign = len(db.execute('pragma foreign_key_check').fetchall())
        tables = [row[0] for row in db.execute("select name from sqlite_master where type='table'")]
        for table in tables:
            db.execute('select count(*) from "' + table.replace('"', '""') + '"').fetchone()
        result['sqlite'][name] = {'quick_check': quick, 'foreign_key_violations': foreign, 'tables_read': len(tables)}
    definitions = {
        'seal': [('seal_cases', field) for field in ('approval_proof_path', 'source_file_path', 'normalized_pdf_path', 'archived_pdf_path', 'preview_pdf_path')] + [('seal_asset_versions', 'image_path')],
        'expenses': [('expenses_batch_items', 'stored_path'), ('expenses_batch_attachments', 'stored_path')],
    }
    for name, fields in definitions.items():
        prefix = '/var/lib/seal' if name == 'seal' else '/var/lib/expenses'
        contents = archive(root / ('seal-files.tar.gz' if name == 'seal' else 'expenses-uploads.tar.gz'))
        counts = {'archive_files': len(contents), 'references': 0, 'missing': 0, 'unmapped': 0}
        for table, field in fields:
            for (value,) in databases[name].execute(f'SELECT "{field}" FROM "{table}" WHERE "{field}" IS NOT NULL AND "{field}" != \'\''):
                counts['references'] += 1
                key = reference_name(value, prefix)
                if key is None:
                    counts['unmapped'] += 1
                elif key not in contents:
                    counts['missing'] += 1
        result['attachments'][name] = counts
    richer = root / ('trada-richer-daily-' + day)
    contents = archive(richer / 'attachments.tar')
    manifest = json.loads((richer / 'attachments-manifest.json').read_text())
    manifest_bad = sum(contents.get(str(PurePosixPath(entry['path']))) != {'size': entry['sizeBytes'], 'sha256': entry['sha256']} for entry in manifest['entries'])
    richer_result = {'archive_files': len(contents), 'manifest_entries': len(manifest['entries']), 'manifest_mismatches': manifest_bad,
                     'database_reference_check': 'not-yet-verified'}
    if args.richer_container:
        inspected = subprocess.run(['docker', 'inspect', args.richer_container], capture_output=True, text=True, check=True)
        container = json.loads(inspected.stdout)[0]
        if container['HostConfig']['NetworkMode'] != 'none' or not container['Config']['Labels'].get('run', '').startswith('cogentia-restore-drill-'):
            raise ValueError('container is not an isolated drill')
        sql = "SELECT coalesce(json_agg(t),'[]'::json) FROM (SELECT storage_key,byte_size,sha256 FROM documents UNION ALL SELECT storage_key,byte_size,sha256 FROM input_draft_attachments WHERE removed_at IS NULL) t"
        queried = subprocess.run(['docker', 'exec', args.richer_container, 'psql', '-X', '-U', 'postgres', '-d', 'cogentia_local', '-Atc', sql], capture_output=True, text=True, check=True)
        refs = json.loads(queried.stdout)
        missing, mismatch = 0, 0
        for ref in refs:
            file = contents.get(str(PurePosixPath(ref['storage_key'])))
            if file is None:
                missing += 1
            elif file != {'size': ref['byte_size'], 'sha256': ref['sha256']}:
                mismatch += 1
        richer_result.update(database_reference_check='completed', database_references=len(refs), missing=missing, hash_or_size_mismatches=mismatch)
    result['attachments']['richer'] = richer_result
    (destination / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2))
    print('private_restore_directory=' + str(destination))


if __name__ == '__main__':
    main()
