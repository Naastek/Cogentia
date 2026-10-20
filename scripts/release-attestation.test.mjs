import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { MAX_AGE_MS, signReleaseAttestation, verifyReleaseAttestation, writeReleaseAttestation, validateAttestationKey } from './release-attestation.mjs';
const key = randomBytes(32).toString('hex');
const now = Date.now();
const payload = { format: 1, sha: 'a'.repeat(40), input: { source: 'b'.repeat(64), dependencies: { root: 'c'.repeat(64) } }, live: { canary: 'passed', audit: 'passed' }, issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString() };
test('attestation validates HMAC, SHA, fields, age and key; file is private', t => {
  const dir = mkdtempSync(join(tmpdir(), 'attestation-')); t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'proof.json');
  writeReleaseAttestation(file, payload, key, { now });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(verifyReleaseAttestation(file, key, { sha: payload.sha, now }).sha, payload.sha);
  for (const options of [{ sha: 'd'.repeat(40), now }, { now: now + 60001 }, { now: now - 1 }, { now, maxAgeMs: 100 }]) assert.throws(() => verifyReleaseAttestation(file, key, options));
  assert.throws(() => verifyReleaseAttestation(file, randomBytes(32).toString('hex'), { now }), /signature/);
  for (const bad of ['', 'a'.repeat(40), 'replace-with-a-random-secret-at-least-32-characters']) assert.throws(() => validateAttestationKey(bad));
  assert.throws(() => validateAttestationKey(key, key), /AUTH_SECRET/);
  for (const field of ['input', 'live', 'issuedAt', 'expiresAt', 'sha']) {
    const value = { ...payload }; delete value[field]; assert.throws(() => signReleaseAttestation(value, key, { now }));
  }
  const signed = signReleaseAttestation(payload, key, { now }); signed.live.audit = 'failed';
  writeFileSync(file, JSON.stringify(signed)); assert.throws(() => verifyReleaseAttestation(file, key, { now }), /signature/);
});

test('attestation lifetime never widens the local live-check freshness window', async () => {
  const { LIVE_TTL_MS } = await import('./verification-cache.mjs');
  assert(MAX_AGE_MS <= LIVE_TTL_MS);
});

test('attestation publication never removes a pre-existing temporary file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'attestation-collision-')); t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'proof.json'); const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, 'another owner');
  assert.throws(() => writeReleaseAttestation(path, payload, key, { now }), /EEXIST/);
  assert.equal(readFileSync(temporary, 'utf8'), 'another owner');
});
