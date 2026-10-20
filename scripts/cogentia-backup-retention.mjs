#!/usr/bin/env node

// Release recovery points remain protected. Apply is restricted to a separate ordinary backup directory.
import { spawnSync } from 'node:child_process';
import { verifyChecksum } from './backup-integrity.mjs';
import { createHash } from 'node:crypto';
import { realpathSync, mkdirSync, rmSync, unlinkSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = '/opt/cogentia/current/.cogentia-releases/cogentia-staging';
const releaseName = /^\d{13}-[0-9a-f]{12}$/;
const dumpName = /^cogentia-\d{8}-\d{6}\.dump$/;
const sha256 = /^[0-9a-f]{64}$/;
const fullSha = /^[0-9a-f]{40}$/;
const knownStatus = new Set(['runtime-verified', 'failed']);

function assertPlainDirectory(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe directory: ${path}`);
}

function assertNoLinkPath(path) {
  let cursor = resolve(path);
  while (true) {
    assertPlainDirectory(cursor);
    const parent = dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

function readJson(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error(`Unsafe metadata: ${path}`);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new Error(`Metadata changed: ${path}`);
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally { closeSync(fd); }
}

function inspectDump(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 5) throw new Error(`Unsafe backup: ${path}`);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new Error(`Backup changed: ${path}`);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let total = 0;
    let prefix = '';
    while (true) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (!count) break;
      if (!total) prefix = buffer.subarray(0, Math.min(count, 5)).toString('ascii');
      total += count;
      hash.update(buffer.subarray(0, count));
    }
    const after = fstatSync(fd);
    if (prefix !== 'PGDMP' || total !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error(`Backup format or size changed: ${path}`);
    return { bytes: total, sha256: hash.digest('hex'), device: stat.dev, inode: stat.ino };
  } finally { closeSync(fd); }
}

function componentShas(latest) {
  const values = new Set();
  for (const state of [latest?.expected, latest?.previous]) {
    for (const service of ['frontend', 'backend']) {
      const sha = state?.[service]?.sha;
      if (!fullSha.test(sha ?? '')) throw new Error('Latest record has incomplete component identity.');
      values.add(sha);
    }
  }
  return values;
}

function recordShas(record) {
  const values = [];
  for (const state of [record.previous, record.expected]) {
    for (const service of ['frontend', 'backend']) {
      const sha = state?.[service]?.sha;
      if (fullSha.test(sha ?? '')) values.push(sha);
    }
  }
  return values;
}

function completeRecord(record) {
  return record?.format === 1 && fullSha.test(record.targetSha ?? '') &&
    knownStatus.has(record.status) &&
    record.backupRequired === true && Array.isArray(record.selected) && record.selected.includes('backend') &&
    typeof record.startedAt === 'string' && Number.isFinite(Date.parse(record.startedAt)) &&
    ['frontend', 'backend'].every(service => fullSha.test(record.previous?.[service]?.sha ?? '') && fullSha.test(record.expected?.[service]?.sha ?? ''));
}

export function buildPlan(root = defaultRoot) {
  if (!isAbsolute(root)) throw new Error('Release root must be absolute.');
  assertNoLinkPath(root);
  if (basename(root) !== 'cogentia-staging' || basename(dirname(root)) !== '.cogentia-releases') throw new Error('Expected Cogentia staging release directory.');
  const pinsPath = join(root, 'retention-pins.json');
  let pins = {};
  try {
    pins = readJson(pinsPath);
    if (!pins || Array.isArray(pins) || typeof pins !== 'object' || Object.entries(pins).some(([id, reason]) => !releaseName.test(id) || typeof reason !== 'string' || !reason.trim())) throw new Error('Invalid pin map.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let latest;
  let identityError;
  try {
    latest = readJson(join(root, 'latest.json'));
    if (latest.format !== 1 || latest.status !== 'runtime-verified') throw new Error('Latest release is not verified.');
    componentShas(latest);
  } catch (error) { identityError = error.message; }
  const protectedShas = identityError ? new Set() : componentShas(latest);
  const items = [];
  const warnings = [];
  for (const name of readdirSync(root).sort()) {
    if (!releaseName.test(name)) continue;
    const run = join(root, name);
    try {
      assertPlainDirectory(run);
      const backupDir = join(run, 'backup');
      let dumps;
      try { assertPlainDirectory(backupDir); dumps = readdirSync(backupDir); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      let record;
      let metadataError;
      try { record = readJson(join(run, 'release.json')); }
      catch (error) { metadataError = error.message; }
      for (const dump of dumps.sort()) {
        if (!dumpName.test(dump)) { warnings.push(`Unrecognized backup entry: ${name}/backup/${dump}`); continue; }
        const path = join(backupDir, dump);
        const reasons = [];
        let file;
        try { file = inspectDump(path); }
        catch (error) { reasons.push('unsafe-or-unreadable-file'); warnings.push(error.message); }
        const metadataMatched = !metadataError && completeRecord(record) && record.targetSha.startsWith(name.slice(-12));
        const backupMatched = !!file && record?.backup?.path === path && sha256.test(record.backup.sha256 ?? '') && record.backup.sha256 === file.sha256;
        if (!metadataMatched) reasons.push('missing-or-unknown-release-metadata');
        if (!backupMatched) reasons.push('backup-record-mismatch');
        if (record?.status !== 'runtime-verified') reasons.push('unfinished-or-failed-release');
        if (record?.recoveryOf || record?.bootstrap) reasons.push('recovery-or-bootstrap-history');
        if (recordShas(record ?? {}).some(sha => protectedShas.has(sha))) reasons.push('current-or-previous-component');
        if (pins[name]) reasons.push(`pin:${pins[name]}`);
        if (identityError) reasons.push('runtime-identity-unverified');
        items.push({ id: name, path, ...(file ?? {}), status: record?.status ?? null, startedAt: record?.startedAt ?? null, recordAndHashMatched: metadataMatched && backupMatched && record.status === 'runtime-verified', reasons });
      }
    } catch (error) { warnings.push(`Unsafe release directory ${name}: ${error.message}`); }
  }
  items.sort((a, b) => b.id.localeCompare(a.id));
  for (const item of items.slice(0, 4)) item.reasons.push('latest-four');
  // A readable PGDMP header is not enough to count as a recovery point. This
  // remains weaker than pg_restore --list and an isolated restore.
  const validRecoveryPoints = items.filter(item => item.recordAndHashMatched);
  if (validRecoveryPoints.length === 1) validRecoveryPoints[0].reasons.push('only-record-matched-release-recovery-point');
  if (validRecoveryPoints.length === 0) for (const item of items) item.reasons.push('no-record-matched-release-recovery-point');
  const candidates = items.filter(item => item.reasons.length === 0).map(item => ({ id: item.id, path: item.path, bytes: item.bytes, sha256: item.sha256, device: item.device, inode: item.inode }));
  const manifest = { format: 1, project: 'cogentia-staging', scope: 'release-custom-format-only', root, actionable: false, formatCheck: 'PGDMP header only; pg_restore and isolated restore required before deletion', identityError: identityError ?? null, items, candidates, warnings };
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  return { ...manifest, digest };
}

export async function ordinaryPlan(directory, now = Date.now()) {
  directory = resolve(directory);
  assertNoLinkPath(directory);
  if (directory.split('/').includes('.cogentia-releases')) throw new Error('Release recovery points may never be deleted by apply.');
  const items = [];
  for (const name of readdirSync(directory).sort()) {
    if (!name.endsWith('.dump')) continue;
    const path = join(directory, name);
    const reasons = [];
    if (!dumpName.test(name)) reasons.push('special-recovery-point');
    const metadata = readJson(`${path}.manifest.json`);
    const file = inspectDump(path);
    const checksum = await verifyChecksum(path);
    if (metadata.format !== 1 || metadata.file !== name || metadata.sha256 !== file.sha256 || metadata.bytes !== file.bytes || checksum.sha256 !== file.sha256 || metadata.pgRestoreList !== 'passed' || !Number.isFinite(Date.parse(metadata.createdAt)) || !metadata.postgres?.version || !metadata.postgres?.user || !metadata.postgres?.database) throw new Error(`Invalid manifest: ${path}`);
    if (metadata.purpose !== 'ordinary') reasons.push('unknown-or-special-purpose');
    if (metadata.release || metadata.releaseId || metadata.pin || metadata.recoveryOf) reasons.push('release-or-pin');
    if (now - Date.parse(metadata.createdAt) < 7 * 86400000) reasons.push('seven-day-window');
    items.push({ path, ...file, createdAt: metadata.createdAt, reasons });
  }
  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.path.localeCompare(a.path));
  for (const item of items.slice(0, 4)) item.reasons.push('latest-four');
  return { directory, items, candidates: items.filter(item => !item.reasons.length), retained: items.filter(item => item.reasons.length) };
}
export async function applyOrdinaryRetention(directory, { confirmation = process.env.CONFIRM_BACKUP_RETENTION, pgRestore = 'pg_restore' } = {}) {
  if (confirmation !== 'YES') throw new Error('Apply requires CONFIRM_BACKUP_RETENTION=YES.');
  directory = resolve(directory);
  assertNoLinkPath(directory);
  if (directory.split('/').includes('.cogentia-releases')) throw new Error('Release recovery points may never be deleted by apply.');
  const lock = join(directory, '.retention.lock');
  mkdirSync(lock, { mode: 0o700 });
  try {
    const plan = await ordinaryPlan(directory);
    // Validate ALL archives and freeze the complete plan before deleting anything.
    for (const item of plan.items) {
      const result = spawnSync(pgRestore, ['--list', item.path], { stdio: 'ignore', timeout: 60000 });
      if (result.error || result.status !== 0) throw new Error(`pg_restore --list failed: ${item.path}`);
    }
    const fresh = await ordinaryPlan(directory);
    if (JSON.stringify(plan) !== JSON.stringify(fresh)) throw new Error('Backup inventory changed; nothing deleted.');
    const deleted = [];
    try {
      for (const item of plan.candidates) {
        // Leave checksum/manifest as audit evidence; never recursively remove folders.
        unlinkSync(item.path);
        deleted.push(item.path);
      }
    } catch (error) {
      error.retentionResult = { error: error.message, deleted, retained: plan.items.filter(item => !deleted.includes(item.path)) };
      throw error;
    }
    return { deleted, retained: plan.retained };
  } finally { rmSync(lock, { recursive: true }); }
}
async function main(args) {
  const apply = args.includes('--apply');
  const rest = args.filter(arg => arg !== '--apply');
  if (rest.length === 2 && rest[0] === '--backup-dir') {
    process.stdout.write(`${JSON.stringify(apply ? await applyOrdinaryRetention(rest[1]) : await ordinaryPlan(rest[1]), null, 2)}\n`);
    return;
  }
  if (apply) throw new Error('--apply requires --backup-dir; release recovery points are protected.');
  if (rest.length > 2 || (rest.length && (rest[0] !== '--release-root' || !rest[1]))) throw new Error('Usage: cogentia-backup-retention.mjs [--release-root <path> | --backup-dir <path> [--apply]]');
  process.stdout.write(`${JSON.stringify(buildPlan(rest[1]), null, 2)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${error.retentionResult ? JSON.stringify(error.retentionResult, null, 2) : error.message}\n`); process.exitCode = 1; }
}
