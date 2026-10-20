import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { writeIntegrity } from './backup-integrity.mjs';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'backup-restore-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts')); mkdirSync(join(root, 'backups')); mkdirSync(join(root, 'bin'));
  for (const name of ['backup-postgres.sh', 'restore-postgres.sh', 'backup-integrity.mjs']) copyFileSync(new URL(name, import.meta.url), join(root, 'scripts', name));
  writeFileSync(join(root, 'scripts/require-staging-env.sh'), `COGENTIA_RESOLVED_ENV_FILE=/synthetic/env
resolve_compose_postgres_identity() { COGENTIA_COMPOSE_POSTGRES_USER=synthetic; COGENTIA_COMPOSE_POSTGRES_DB=synthetic; }
read_effective_env_value() { printf ''; }
`);
  writeFileSync(join(root, 'bin/df'), '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted"\necho "fixture 999999999 0 999999999 0% /"\n', { mode: 0o700 });
  writeFileSync(join(root, 'scripts/compose.cjs'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');
if(args.includes('pg_dump')) { process.stdout.write('PGDMP synthetic rollback archive'); }
else if(args.includes('pg_restore')) {
 const data=fs.readFileSync(0,'utf8');
 if(args.includes('--list')) { if(process.env.BAD_LIST==='1') process.exit(8); }
 else if(data.includes('incoming') || process.env.FAIL_ROLLBACK==='1') process.exit(7);
} else if(args.includes('ps')) { if(args.includes('--status')) console.log('postgres'); else console.log('exited'); }
else if(args.includes('pg_isready')) process.exit(0);
else if(args.includes('psql')) {
 if(args.includes('SELECT pg_database_size(current_database())')) console.log('1000');
 else if(args.includes('SHOW server_version')) console.log('17.6');
 else fs.readFileSync(0,'utf8');
} else if(args.includes('sh')) { console.log('Filesystem 1024-blocks Used Available Capacity Mounted\\nfixture 999999999 0 999999999 0% /'); }
`, { mode: 0o700 });
  writeFileSync(join(root, 'scripts/compose.sh'), '#!/bin/sh\nexec node -- "$(dirname "$0")/compose.cjs" "$@"\n', { mode: 0o700 });
  const log = join(root, 'calls');
  const env = { ...process.env, CALLS: log, BACKUP_DIR: join(root, 'backups'), RESTORE_ROLLBACK_BACKUP_DIR: join(root, 'backups'), PATH: `${join(root, 'bin')}:${process.env.PATH}` };
  return { root, log, env, run: (script, args = [], overrides = {}) => spawnSync('bash', [join(root, 'scripts', script), ...args], { env: { ...env, ...overrides }, input: 'RESTORE\n', encoding: 'utf8' }) };
}
test('backup writes verifiable checksum and manifest; required remote failure preserves local dump', t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'bin/rsync'), '#!/bin/sh\nexit 9\n', { mode: 0o700 });
  const result = f.run('backup-postgres.sh', [], { BACKUP_REMOTE_REQUIRED: 'true', BACKUP_REMOTE_TARGET: 'synthetic:backup' });
  assert.notEqual(result.status, 0, result.stderr);
  assert.match(result.stderr, /Remote backup copy failed/);
  const files = readdirSync(f.env.BACKUP_DIR); const dump = files.find(x => x.endsWith('.dump'));
  assert(dump); assert(files.includes(`${dump}.sha256`));
  const manifest = JSON.parse(readFileSync(join(f.env.BACKUP_DIR, `${dump}.manifest.json`)));
  assert.equal(manifest.pgRestoreList, 'passed'); assert.equal(manifest.postgres.version, '17.6');
});
test('restore refuses missing or bad checksum before database access', t => {
  const f = fixture(t); const file = join(f.root, 'incoming.dump'); writeFileSync(file, 'PGDMP incoming');
  const missing = f.run('restore-postgres.sh', [file]); assert.notEqual(missing.status, 0); assert.match(missing.stderr, /Missing archive/);
  assert.equal(existsSync(f.log), false);
  writeFileSync(`${file}.sha256`, 'invalid');
  const bad = f.run('restore-postgres.sh', [file]); assert.notEqual(bad.status, 0); assert.match(bad.stderr, /checksum mismatch/);
  assert.equal(existsSync(f.log), false);
});
for (const fail of [false, true]) test(`restore failure attempts exactly one rollback and reports ${fail ? 'failure' : 'success'}`, async t => {
  const f = fixture(t); const file = join(f.root, 'incoming.dump'); writeFileSync(file, 'PGDMP incoming');
  await writeIntegrity(file, { version: '17', user: 'synthetic', database: 'synthetic' });
  const result = f.run('restore-postgres.sh', [file], { FAIL_ROLLBACK: fail ? '1' : '' });
  assert.notEqual(result.status, 0); assert.match(result.stderr, fail ? /automatic rollback FAILED/ : /Automatic rollback succeeded/);
  const calls = readFileSync(f.log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.filter(args => args.includes('pg_restore') && args.includes('--single-transaction')).length, 2);
});

test('encrypted remote transfer excludes plaintext dump and preserves local recovery archive', t => {
  const f = fixture(t);
  const key = join(f.root, 'key'); writeFileSync(key, 'synthetic-passphrase', { mode: 0o600 });
  writeFileSync(join(f.root, 'bin/gpg'), '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = --output ]; then shift; output="$1"; fi; shift; done\nprintf "synthetic ciphertext" > "$output"\n', { mode: 0o700 });
  writeFileSync(join(f.root, 'bin/rsync'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$REMOTE_CALLS"\n', { mode: 0o700 });
  const remoteCalls = join(f.root, 'remote-calls');
  const result = f.run('backup-postgres.sh', [], { BACKUP_ENCRYPTION_KEY_FILE: key, BACKUP_REMOTE_TARGET: 'synthetic:backup', BACKUP_REMOTE_REQUIRED: 'true', REMOTE_CALLS: remoteCalls });
  assert.equal(result.status, 0, result.stderr);
  const files = readdirSync(f.env.BACKUP_DIR); const dump = files.find(x => x.endsWith('.dump'));
  assert(dump); assert(files.includes(`${dump}.gpg`));
  const transfer = readFileSync(remoteCalls, 'utf8').trim().split('\n');
  assert(transfer.some(x => x.endsWith('.dump.gpg')));
  assert(!transfer.some(x => x.endsWith('.dump')));
  assert.equal(JSON.parse(readFileSync(join(f.env.BACKUP_DIR, `${dump}.gpg.manifest.json`))).pgRestoreList, 'plaintext-validated-before-encryption');
});

test('backup never overwrites or removes an existing archive with the same name', t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'bin/date'), '#!/bin/sh\nprintf "20200101-010101\\n"\n', { mode: 0o700 });
  const existing = join(f.env.BACKUP_DIR, 'cogentia-20200101-010101.dump'); writeFileSync(existing, 'PGDMP existing recovery point');
  const result = f.run('backup-postgres.sh');
  assert.notEqual(result.status, 0); assert.equal(readFileSync(existing, 'utf8'), 'PGDMP existing recovery point');
  assert.equal(existsSync(f.log), false);
});

test('restore disk preflight fails before creating rollback or resetting schema', async t => {
  const f = fixture(t); const file = join(f.root, 'incoming.dump'); writeFileSync(file, 'PGDMP incoming');
  await writeIntegrity(file, { version: '17', user: 'synthetic', database: 'synthetic' });
  writeFileSync(join(f.root, 'bin/df'), '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted"\necho "fixture 100 99 1 99% /"\n');
  const result = f.run('restore-postgres.sh', [file]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /Insufficient/);
  const calls = readFileSync(f.log, 'utf8'); assert.doesNotMatch(calls, /pg_dump|--single-transaction|ON_ERROR_STOP/);
});
