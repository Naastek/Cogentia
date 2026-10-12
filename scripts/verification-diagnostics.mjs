import { createHash, createHmac, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { verificationEnvironmentEntries } from './verification-cache.mjs';

const keyFilename = 'environment-diagnostic.key';
const namePattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const hashPattern = /^[a-f0-9]{64}$/;

function privateOwned(stat, maximumMode) {
  return (typeof process.getuid !== 'function' || stat.uid === process.getuid())
    && (stat.mode & 0o777 & ~maximumMode) === 0;
}

/** Diagnostic-only: creates a private local key; unsafe storage never changes gate eligibility. */
export function captureEnvironmentDiagnostic(directory, env = process.env) {
  let fd;
  try {
    for (const path of [dirname(directory), directory]) {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    }
    if (!privateOwned(lstatSync(directory), 0o700)) return null;
    const entries = verificationEnvironmentEntries(env);
    if (entries.some(([name, value]) => !namePattern.test(name) || typeof value !== 'string')) return null;
    const path = join(directory, keyFilename);
    try {
      fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeFileSync(fd, randomBytes(32));
      closeSync(fd); fd = undefined;
    } catch (error) { if (error.code !== 'EEXIST') return null; }
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== 32 || !privateOwned(stat, 0o600)) return null;
    const key = readFileSync(fd);
    return {
      version: 1,
      keyId: createHash('sha256').update(key).digest('hex'),
      entries: Object.fromEntries(entries.map(([name, value]) => [name,
        createHmac('sha256', key).update(JSON.stringify([name, value])).digest('hex')]))
    };
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
}

function valid(snapshot) {
  return snapshot?.version === 1 && hashPattern.test(snapshot.keyId)
    && snapshot.entries !== null && typeof snapshot.entries === 'object' && !Array.isArray(snapshot.entries)
    && Object.entries(snapshot.entries).every(([name, hash]) => namePattern.test(name) && typeof hash === 'string' && hashPattern.test(hash));
}

/** Public report contains names and change kinds only, never values, HMACs or key material. */
export function describeEnvironmentChanges(previous, current) {
  const empty = { added: [], removed: [], changed: [] };
  if (!valid(current)) return { status: 'unavailable', ...empty };
  if (!previous) return { status: 'baseline-missing', ...empty };
  if (!valid(previous)) return { status: 'baseline-invalid', ...empty };
  if (previous.keyId !== current.keyId) return { status: 'key-changed', ...empty };
  const before = previous.entries;
  const after = current.entries;
  return {
    status: 'compared',
    added: Object.keys(after).filter(name => !Object.hasOwn(before, name)).sort(),
    removed: Object.keys(before).filter(name => !Object.hasOwn(after, name)).sort(),
    changed: Object.keys(after).filter(name => Object.hasOwn(before, name) && before[name] !== after[name]).sort()
  };
}
