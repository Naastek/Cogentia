import { spawnSync } from 'node:child_process';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

export function isApplyRequested(argv = process.argv.slice(2)) {
  const unexpected = argv.filter((argument) => argument !== '--apply');
  if (unexpected.length > 0 || argv.filter((argument) => argument === '--apply').length > 1) {
    console.error('The only supported argument is an optional single --apply.');
    process.exit(2);
  }
  return argv.includes('--apply');
}

export async function requireApplySafety({ apply, confirmationVariable, confirmationValue = 'YES' }) {
  if (!apply) return null;

  if (process.env[confirmationVariable] !== confirmationValue) {
    console.error(`Set ${confirmationVariable}=${confirmationValue} to apply this maintenance operation.`);
    process.exit(2);
  }

  const verifiedBackup = String(process.env.VERIFIED_POSTGRES_BACKUP || '').trim();
  if (!verifiedBackup || !isAbsolute(verifiedBackup)) {
    console.error('Set VERIFIED_POSTGRES_BACKUP to an absolute path for the reviewed pg_dump -Fc archive.');
    process.exit(2);
  }

  let handle;
  try {
    handle = await open(verifiedBackup, 'r');
  } catch {
    console.error(`VERIFIED_POSTGRES_BACKUP does not exist or is not readable: ${verifiedBackup}`);
    process.exit(2);
  }

  try {
    const header = Buffer.alloc(5);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead !== header.length || header.toString('ascii') !== 'PGDMP') {
      console.error('VERIFIED_POSTGRES_BACKUP is not a PostgreSQL custom-format pg_dump archive.');
      process.exit(2);
    }
  } finally {
    await handle.close();
  }

  const validation = spawnSync(process.env.PG_RESTORE_BIN || 'pg_restore', ['--list', verifiedBackup], {
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe']
  });
  if (validation.error || validation.status !== 0) {
    console.error(`pg_restore --list failed for VERIFIED_POSTGRES_BACKUP: ${validation.stderr || validation.error?.message || 'unknown error'}`);
    process.exit(2);
  }

  return verifiedBackup;
}
