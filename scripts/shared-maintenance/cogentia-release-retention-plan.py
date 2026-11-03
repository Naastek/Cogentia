#!/usr/bin/env python3
"""Read-only planner; called under both backup and deployment locks."""
import json, pathlib, re, hashlib, subprocess, os, sys, stat, datetime
ROOT=pathlib.Path('/opt/cogentia/current/.cogentia-releases/cogentia-staging')
def plain(p,directory=False):
 s=p.lstat()
 if not (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode) and s.st_nlink==1):raise RuntimeError('Unsafe path: '+str(p))
 return s
def select(items,protected,pins):
 valid=[x for x in items if x['valid']]
 if len(valid)<4:raise RuntimeError('Fewer than four verified release backups')
 keep={x['id'] for x in valid[:4]}|set(pins)
 return [x for x in items if x['valid'] and x['id'] not in keep and not x['special'] and not (set(x['shas'])&protected)]

ARCHIVE_NAME = r'cogentia-\d{8}-\d{6}\.dump'

def read_sidecar(path):
    info = plain(path)
    if info.st_size > 1024 * 1024:
        raise RuntimeError('Oversized backup integrity evidence: ' + str(path))
    return path.read_text()


def verify_sidecars(archive, record, actual=None):
    """Use backup-integrity.mjs's writer contract, bound to release.json.

    Integrity files survive a retired dump as evidence, not a recovery point.
    Their stored bytes cannot be reverified without the dump. The caller must
    still enforce release protection before treating them as retired evidence;
    they never substitute for one of the four retained archives.
    """
    digest = record['backup']['sha256']
    checksum = pathlib.Path(str(archive) + '.sha256')
    manifest = pathlib.Path(str(archive) + '.manifest.json')
    if not checksum.exists() or not manifest.exists():
        raise RuntimeError('Incomplete backup integrity evidence: ' + str(archive))
    if read_sidecar(checksum).strip() != digest + '  ' + archive.name:
        raise RuntimeError('Backup checksum evidence mismatch: ' + str(archive))
    metadata = json.loads(read_sidecar(manifest))
    if not isinstance(metadata, dict):
        raise RuntimeError('Invalid backup manifest: ' + str(archive))
    try:
        created = datetime.datetime.fromisoformat(metadata.get('createdAt', '').replace('Z', '+00:00'))
    except (ValueError, TypeError, AttributeError) as error:
        raise RuntimeError('Invalid backup manifest timestamp: ' + str(archive)) from error
    postgres = metadata.get('postgres')
    release_sha = metadata.get('releaseSha')
    if (type(metadata.get('format')) is not int or metadata['format'] != 1
            or metadata.get('file') != archive.name or metadata.get('sha256') != digest
            or type(metadata.get('bytes')) is not int or metadata['bytes'] < 5
            or (actual is not None and metadata['bytes'] != actual)
            or created.tzinfo is None or metadata.get('pgRestoreList') != 'passed'
            or not isinstance(postgres, dict)
            or any(not isinstance(postgres.get(key), str) or not postgres[key].strip()
                   for key in ('version', 'user', 'database'))
            or metadata.get('purpose') != 'release' or metadata.get('release') is not True
            or (release_sha is not None and (not isinstance(release_sha, str)
                or re.fullmatch('[a-f0-9]{40}', release_sha) is None
                or release_sha != record.get('targetSha')))):
        raise RuntimeError('Backup manifest mismatch: ' + str(archive))


def archive_paths(directory, record):
    """Validate entries and keep missing archives visible to retention policy."""
    groups = {}
    for entry in sorted(directory.iterdir()):
        match = re.fullmatch('(' + ARCHIVE_NAME + r')(\.sha256|\.manifest\.json)?', entry.name)
        if match is None:
            raise RuntimeError('Unknown backup entry ' + str(entry))
        plain(entry)
        groups.setdefault(match[1], set()).add(match[2] or '')
    archives, missing = [], []
    for name, suffixes in groups.items():
        archive = directory / name
        backup = record.get('backup', {})
        if (backup.get('path') != str(archive) or not isinstance(backup.get('sha256'), str)
                or re.fullmatch('[a-f0-9]{64}', backup['sha256']) is None):
            raise RuntimeError('Backup release binding mismatch ' + str(archive))
        sidecars = suffixes - {''}
        if sidecars and sidecars != {'.sha256', '.manifest.json'}:
            raise RuntimeError('Incomplete backup integrity evidence: ' + str(archive))
        if '' not in suffixes:
            verify_sidecars(archive, record)
            missing.append(archive)
            continue
        before = plain(archive)
        digest = hashlib.sha256()
        with archive.open('rb') as stream:
            if stream.read(5) != b'PGDMP':
                raise RuntimeError('Invalid backup header')
            stream.seek(0)
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(block)
        after = plain(archive)
        if ((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns)
                != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)
                or backup['sha256'] != digest.hexdigest()):
            raise RuntimeError('Backup checksum mismatch ' + str(archive))
        if sidecars:
            verify_sidecars(archive, record, before.st_size)
        archives.append(archive)
    return archives, missing

def main():
 for p in [ROOT,*ROOT.parents]:plain(p,True)
 latest=json.loads((ROOT/'latest.json').read_text())
 if latest.get('status')!='runtime-verified':raise RuntimeError('Latest release not verified')
 protected={latest[s][k]['sha'] for s in ['expected','previous'] for k in ['frontend','backend']}
 if any(not re.fullmatch('[a-f0-9]{40}',s) for s in protected):raise RuntimeError('Unknown runtime SHA')
 pins={}
 if (ROOT/'retention-pins.json').exists():pins=json.loads((ROOT/'retention-pins.json').read_text())
 items=[]
 for d in sorted(ROOT.iterdir(),reverse=True):
  if not re.fullmatch(r'\d{13}-[a-f0-9]{12}',d.name):continue
  plain(d,True)
  b=d/'backup'
  if not b.exists():continue
  plain(b,True); plain(d/'release.json');r=json.loads((d/'release.json').read_text())
  archives, missing = archive_paths(b, r)
  for p in archives + missing:
   shas=[r.get(s,{}).get(k,{}).get('sha') for s in ['expected','previous'] for k in ['frontend','backend']]
   items.append({'id':d.name,'path':str(p),'valid':r.get('status')=='runtime-verified' and r.get('format')==1,'special':bool(r.get('bootstrap') or r.get('recoveryOf')),'shas':shas,'available':p in archives})
 # Rank all recorded verified releases, including missing-archive evidence, so
 # losing a recent/pinned/current archive cannot silently promote an older one.
 candidates=select(items,protected,pins); deletes={x['path'] for x in candidates}
 for x in items:
  if not x['available'] and x['path'] not in deletes:
   raise RuntimeError('Required retained release archive is missing: '+x['path'])
 if sum(x['valid'] and x['available'] for x in items)<4:
  raise RuntimeError('Fewer than four available verified release backups')
 for x in items:
  if x['available'] and x['path'] not in deletes:
   with open(x['path'],'rb') as f:subprocess.run(['docker','exec','-i','cogentia-staging-postgres-1','pg_restore','--list'],stdin=f,stdout=subprocess.DEVNULL,check=True)
 for x in candidates:
  if x['available']:print(x['path'])
if __name__=='__main__':main()
