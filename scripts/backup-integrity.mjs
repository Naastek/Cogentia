#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { realpathSync, createReadStream, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
export async function fingerprint(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 5) throw new Error('Unsafe or empty archive.');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  const after = lstatSync(file);
  if (stat.ino !== after.ino || stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) throw new Error('Archive changed during hashing.');
  return { sha256: hash.digest('hex'), bytes: stat.size };
}
export async function verifyChecksum(file) {
  const actual = await fingerprint(file);
  const expected = readFileSync(`${file}.sha256`, 'utf8').trim();
  if (expected !== `${actual.sha256}  ${basename(file)}`) throw new Error('Archive checksum mismatch.');
  return actual;
}
export async function verifyManifest(file) {
  const actual = await verifyChecksum(file);
  const metadata = JSON.parse(readFileSync(`${file}.manifest.json`, 'utf8'));
  if (metadata.format !== 1 || metadata.file !== basename(file) || metadata.sha256 !== actual.sha256 || metadata.bytes !== actual.bytes || !Number.isFinite(Date.parse(metadata.createdAt)) || !['passed', 'plaintext-validated-before-encryption'].includes(metadata.pgRestoreList) || ['version', 'user', 'database'].some(key => typeof metadata.postgres?.[key] !== 'string' || !metadata.postgres[key].trim())) throw new Error('Archive manifest mismatch or missing PostgreSQL identity.');
  return metadata;
}
export async function writeIntegrity(file, postgres, encrypted = false) {
  const actual = await fingerprint(file);
  const release = resolve(file).split(sep).includes('.cogentia-releases') || Boolean(process.env.COGENTIA_RELEASE_SHA);
  const purpose = release ? 'release' : /^cogentia-\d{8}-\d{6}\.dump(?:\.gpg)?$/.test(basename(file)) ? 'ordinary' : 'special-recovery-point';
  writeFileSync(`${file}.sha256`, `${actual.sha256}  ${basename(file)}\n`, { mode: 0o600, flag: 'wx' });
  writeFileSync(`${file}.manifest.json`, `${JSON.stringify({ format: 1, file: basename(file), purpose, ...(release ? { release: true, releaseSha: process.env.COGENTIA_RELEASE_SHA ?? null } : {}), ...actual, createdAt: new Date().toISOString(), postgres, pgRestoreList: encrypted ? 'plaintext-validated-before-encryption' : 'passed' }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await verifyManifest(file);
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, file, version, user, database] = process.argv.slice(2);
    if (mode === 'write' || mode === 'encrypted') await writeIntegrity(file, { version, user, database }, mode === 'encrypted');
    else if (mode === 'verify') await verifyChecksum(file);
    else throw new Error('Usage: backup-integrity.mjs write|verify <archive> [version user database]');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
