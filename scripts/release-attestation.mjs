#!/usr/bin/env node
import { createHmac, timingSafeEqual } from 'node:crypto';
import { openSync, closeSync, realpathSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Do not extend the existing 15-minute live verification freshness window.
export const MAX_AGE_MS = 15 * 60 * 1000;
export function validateAttestationKey(key, authSecret = process.env.AUTH_SECRET) {
  if (typeof key !== 'string' || key.trim().length < 32 || new Set(key).size < 8 || /^(.{1,16})\1+$/.test(key) || /replace|placeholder|change.?me|example|todo|verification.only/i.test(key)) throw new Error('RELEASE_ATTESTATION_KEY must be a non-placeholder random secret of at least 32 characters.');
  if (authSecret && key === authSecret) throw new Error('RELEASE_ATTESTATION_KEY must not equal AUTH_SECRET.');
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function validate(value, { sha, now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  if (value?.format !== 1 || typeof value.sha !== 'string' || !/^[a-f0-9]{40}$/.test(value.sha) || (sha !== undefined && value.sha !== sha)) throw new Error('Invalid attestation format or SHA mismatch.');
  if (typeof value.input?.source !== 'string' || !/^[a-f0-9]{64}$/.test(value.input.source) || !value.input?.dependencies || typeof value.input.dependencies !== 'object' || Array.isArray(value.input.dependencies) || !Object.keys(value.input.dependencies).length || Object.values(value.input.dependencies).some(v => typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v))) throw new Error('Missing source/dependency fingerprints.');
  if (value.live?.canary !== 'passed' || value.live?.audit !== 'passed') throw new Error('Missing passed live canary/audit evidence.');
  if (typeof value.issuedAt !== 'string' || typeof value.expiresAt !== 'string') throw new Error('Missing attestation timestamps.');
  const issued = Date.parse(value.issuedAt), expires = Date.parse(value.expiresAt);
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0 || !Number.isFinite(issued) || !Number.isFinite(expires) || issued > now || expires <= now || expires <= issued || now - issued > maxAgeMs || expires - issued > maxAgeMs) throw new Error('Attestation expired or invalid timestamps.');
}
export function signReleaseAttestation(value, key, options = {}) {
  validateAttestationKey(key);
  const { hmac: ignored, ...payload } = JSON.parse(JSON.stringify(value));
  validate(payload, options);
  return { ...payload, hmac: createHmac('sha256', key).update(canonical(payload)).digest('hex') };
}
export function verifyReleaseAttestation(file, key, options = {}) {
  validateAttestationKey(key);
  const value = JSON.parse(readFileSync(file, 'utf8'));
  const { hmac, ...payload } = value;
  if (typeof hmac !== 'string' || !/^[a-f0-9]{64}$/.test(hmac)) throw new Error('Missing attestation signature.');
  const expected = createHmac('sha256', key).update(canonical(payload)).digest();
  if (!timingSafeEqual(Buffer.from(hmac, 'hex'), expected)) throw new Error('Attestation signature mismatch.');
  validate(payload, options);
  return value;
}
export function writeReleaseAttestation(file, value, key, options) {
  const signed = signReleaseAttestation(value, key, options);
  const temporary = `${file}.${process.pid}.tmp`;
  let fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify(signed, null, 2)}\n`);
    closeSync(fd); fd = null;
    renameSync(temporary, file);
  } finally {
    if (fd !== null) closeSync(fd);
    rmSync(temporary, { force: true });
  }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, file, sha, ...extra] = process.argv.slice(2);
    if (command !== 'verify' || !file || !/^[a-f0-9]{40}$/.test(sha ?? '') || extra.length) throw new Error('Usage: node scripts/release-attestation.mjs verify <file> <full-sha>');
    verifyReleaseAttestation(file, process.env.RELEASE_ATTESTATION_KEY, { sha });
    console.log(`Release attestation verified for ${sha}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
