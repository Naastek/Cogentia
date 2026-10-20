import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildPlan } from './cogentia-backup-retention.mjs';

const sha = n => String(n).repeat(40);
const state = (frontend, backend) => ({ frontend: { sha: sha(frontend) }, backend: { sha: sha(backend) } });

function fixture(t, count = 6) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'cogentia-retention-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, '.cogentia-releases', 'cogentia-staging');
  mkdirSync(root, { recursive: true });
  const entries = [];
  for (let i = 1; i <= count; i++) {
    const id = `${String(i).padStart(13, '0')}-${String(i).repeat(12)}`;
    const directory = join(root, id);
    const backup = join(directory, 'backup');
    mkdirSync(backup, { recursive: true });
    const path = join(backup, `cogentia-202609${String(i).padStart(2, '0')}-010101.dump`);
    const body = Buffer.from(`PGDMP fixture ${i}`);
    writeFileSync(path, body);
    const record = {
      format: 1, targetSha: sha(i), status: 'runtime-verified', backupRequired: true, selected: ['backend'],
      previous: state(i, i), expected: state(i, i),
      startedAt: new Date(2026, 8, i).toISOString(),
      backup: { path, sha256: createHash('sha256').update(body).digest('hex') }
    };
    writeFileSync(join(directory, 'release.json'), JSON.stringify(record));
    entries.push({ id, path, directory, record });
  }
  writeFileSync(join(root, 'latest.json'), JSON.stringify({ ...entries.at(-1).record, previous: state(count - 1, count - 1) }));
  return { root, entries };
}

test('keeps latest four and current/previous component versions; proposes older verified backups', t => {
  const { root, entries } = fixture(t);
  const plan = buildPlan(root);
  assert.equal(plan.actionable, false);
  assert.deepEqual(plan.candidates.map(item => item.id), [entries[1].id, entries[0].id]);
  assert(plan.items.find(item => item.id === entries[4].id).reasons.includes('current-or-previous-component'));
  assert.equal(plan.candidates[0].sha256.length, 64);
  assert.equal(plan.digest.length, 64);
});

test('pins and failed or unknown release metadata protect backups', t => {
  const { root, entries } = fixture(t, 7);
  writeFileSync(join(root, 'retention-pins.json'), JSON.stringify({ [entries[0].id]: 'month-end review' }));
  const failed = { ...entries[1].record, status: 'failed' };
  writeFileSync(join(entries[1].directory, 'release.json'), JSON.stringify(failed));
  writeFileSync(join(entries[2].directory, 'release.json'), '{}');
  const plan = buildPlan(root);
  assert.deepEqual(plan.candidates, []);
  assert(plan.items.find(item => item.id === entries[0].id).reasons.includes('pin:month-end review'));
  assert(plan.items.find(item => item.id === entries[1].id).reasons.includes('unfinished-or-failed-release'));
  assert(plan.items.find(item => item.id === entries[2].id).reasons.includes('missing-or-unknown-release-metadata'));
});

test('changed bytes and symlink backup never enter candidates', t => {
  const { root, entries } = fixture(t);
  writeFileSync(entries[0].path, Buffer.from('PGDMP modified'));
  rmSync(entries[1].path);
  symlinkSync(entries[2].path, entries[1].path);
  const plan = buildPlan(root);
  assert.deepEqual(plan.candidates, []);
  assert(plan.items.find(item => item.id === entries[0].id).reasons.includes('backup-record-mismatch'));
  assert(plan.items.find(item => item.id === entries[1].id).reasons.includes('unsafe-or-unreadable-file'));
});

test('untrusted latest identity protects every backup', t => {
  const { root } = fixture(t);
  writeFileSync(join(root, 'latest.json'), '{}');
  const plan = buildPlan(root);
  assert.equal(plan.candidates.length, 0);
  assert(plan.items.every(item => item.reasons.includes('runtime-identity-unverified')));
});

test('sole record-matched release backup is protected as a recovery point', t => {
  const { root } = fixture(t, 1);
  writeFileSync(join(root, 'latest.json'), JSON.stringify({ format: 1, status: 'runtime-verified', previous: state(8, 8), expected: state(9, 9) }));
  const plan = buildPlan(root);
  assert.equal(plan.candidates.length, 0);
  assert(plan.items[0].reasons.includes('only-record-matched-release-recovery-point'));
});

test('four newer hash mismatches leave the older record-matched backup protected', t => {
  const { root, entries } = fixture(t, 5);
  for (const entry of entries.slice(1)) writeFileSync(entry.path, Buffer.from('PGDMP changed after release'));
  const plan = buildPlan(root);
  assert.deepEqual(plan.candidates, []);
  const older = plan.items.find(item => item.id === entries[0].id);
  assert.equal(older.recordAndHashMatched, true);
  assert(older.reasons.includes('only-record-matched-release-recovery-point'));
  assert(plan.items.filter(item => item.recordAndHashMatched).length === 1);
});

test('zero record-matched backups blocks every candidate', t => {
  const { root, entries } = fixture(t, 5);
  for (const entry of entries) writeFileSync(entry.path, Buffer.from('PGDMP changed after release'));
  const plan = buildPlan(root);
  assert.deepEqual(plan.candidates, []);
  assert(plan.items.every(item => item.reasons.includes('no-record-matched-release-recovery-point')));
});

test('rejects a symlinked release root', t => {
  const { root } = fixture(t);
  const link = join(join(root, '..'), 'linked');
  symlinkSync(root, link);
  assert.throws(() => buildPlan(join(link, 'anything')), /Unsafe directory|ENOENT/);
  assert.match(readFileSync(join(root, 'latest.json'), 'utf8'), /runtime-verified/);
});

async function ordinaryFixture(t) {
  const { writeIntegrity } = await import('./backup-integrity.mjs');
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'ordinary-backups-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const paths = [];
  for (let i = 1; i <= 6; i++) {
    const path = join(base, `cogentia-2020010${i}-010101.dump`);
    writeFileSync(path, `PGDMP ordinary fixture ${i}`);
    await writeIntegrity(path, { version: '17', user: 'synthetic', database: 'synthetic' });
    const manifest = JSON.parse(readFileSync(`${path}.manifest.json`));
    manifest.createdAt = `2020-01-0${i}T00:00:00Z`;
    writeFileSync(`${path}.manifest.json`, JSON.stringify(manifest));
    paths.push(path);
  }
  const validator = join(base, 'pg-restore-stub');
  writeFileSync(validator, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  return { base, paths, validator };
}
test('apply refuses no confirmation and every release directory', async t => {
  const { applyOrdinaryRetention } = await import('./cogentia-backup-retention.mjs');
  const { root } = fixture(t);
  await assert.rejects(applyOrdinaryRetention(root, { confirmation: '' }), /CONFIRM/);
  await assert.rejects(applyOrdinaryRetention(root, { confirmation: 'YES' }), /Release recovery/);
});
test('apply only deletes old ordinary archives; keeps newest four and pins', async t => {
  const { applyOrdinaryRetention } = await import('./cogentia-backup-retention.mjs');
  const f = await ordinaryFixture(t);
  const manifest = JSON.parse(readFileSync(`${f.paths[0]}.manifest.json`)); manifest.pin = 'special';
  writeFileSync(`${f.paths[0]}.manifest.json`, JSON.stringify(manifest));
  const result = await applyOrdinaryRetention(f.base, { confirmation: 'YES', pgRestore: f.validator });
  assert.deepEqual(result.deleted, [f.paths[1]]);
  assert.equal(result.retained.length, 5);
  assert.equal(readFileSync(`${f.paths[1]}.manifest.json`, 'utf8').length > 0, true);
});
test('any manifest or pg_restore failure aborts the entire batch before deleting', async t => {
  const { applyOrdinaryRetention } = await import('./cogentia-backup-retention.mjs');
  for (const mode of ['manifest', 'decode']) {
    const f = await ordinaryFixture(t);
    if (mode === 'manifest') writeFileSync(`${f.paths[5]}.manifest.json`, '{}');
    else writeFileSync(f.validator, '#!/bin/sh\nexit 1\n');
    await assert.rejects(applyOrdinaryRetention(f.base, { confirmation: 'YES', pgRestore: f.validator }));
    for (const path of f.paths) assert.match(readFileSync(path, 'utf8'), /PGDMP/);
  }
});

test('copied release archives and unknown purpose manifests remain protected in ordinary directory', async t => {
  const { applyOrdinaryRetention } = await import('./cogentia-backup-retention.mjs');
  const f = await ordinaryFixture(t);
  const release = JSON.parse(readFileSync(`${f.paths[0]}.manifest.json`)); release.purpose = 'release'; release.release = true;
  writeFileSync(`${f.paths[0]}.manifest.json`, JSON.stringify(release));
  const unknown = JSON.parse(readFileSync(`${f.paths[1]}.manifest.json`)); delete unknown.purpose;
  writeFileSync(`${f.paths[1]}.manifest.json`, JSON.stringify(unknown));
  const result = await applyOrdinaryRetention(f.base, { confirmation: 'YES', pgRestore: f.validator });
  assert.deepEqual(result.deleted, []); assert.equal(result.retained.length, 6);
});
